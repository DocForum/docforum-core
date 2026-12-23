import { prisma } from '../../../db/prisma-client';
import { Prisma } from '@prisma/client';
import type {
  ReferralExpiryReason as ExpiryReason,
  ReferralStatus,
  ReferralDeclineReason,
} from '@prisma/client';
import type { ChainNode } from '../loop';

type DbClient = typeof prisma | Prisma.TransactionClient;

export interface CreateReferralData {
  patientProfileId: string;
  sourceConsultationId: string;
  referringDoctorId: string;
  targetDoctorId: string;
  targetSpecialtyId?: string;
  snapshotNotes: string;
  snapshotIntake?: string | null;
  parentReferralId?: string;
  loopFlaggedAt?: Date;
  loopFlagReason?: string;
}

export function createReferral(db: DbClient, data: CreateReferralData) {
  return db.referral.create({ data });
}

/**
 * Active load per target doctor (issue #6, ADR 0008): referrals still
 * `pending` or `accepted`. Terminal rows are excluded on purpose — a
 * completed/declined/expired/cancelled referral is no longer outstanding
 * work, so it must stop steering where future referrals land. Doctors
 * with no rows are simply absent from the result (load = 0).
 */

/**
 * Issue #365: serialise specialty-only routing per specialty for the rest of
 * the transaction. Without it, concurrent referrals into the same specialty
 * all read the same load counts and pick the same least-loaded doctor, piling
 * work onto one specialist. A transaction-scoped advisory lock is released on
 * commit/rollback, so it cannot leak. `hashtextextended` maps the specialty id
 * to a stable bigint lock key.
 */
export function lockRoutingForSpecialty(db: DbClient, specialtyId: string) {
  // Cast the void return to text: Prisma cannot deserialize `void`.
  return db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${specialtyId}, 0))::text AS lock`;
}

export function countActiveReferralsByTargetDoctor(db: DbClient, targetDoctorIds: string[]) {
  return db.referral.groupBy({
    by: ['targetDoctorId'],
    where: { targetDoctorId: { in: targetDoctorIds }, status: { in: ['pending', 'accepted'] } },
    _count: { _all: true },
  });
}

export function findReferralById(db: DbClient, id: string) {
  return db.referral.findUnique({ where: { id } });
}

/**
 * The referral state machine's only write path for status transitions: a
 * conditional UPDATE that matches the expected *current* (status,
 * resultingAppointmentId) pair — the same shape as availability's
 * claimOpenSlot. Two callers racing on the same referral (a double-fired
 * cascade hook, a concurrent accept) can never both match; the loser sees
 * `count === 0`. This is what makes the cascade rules idempotent by
 * construction (issue #67), rather than trusting callers to only fire
 * once.
 */
export function updateReferralConditional(
  db: DbClient,
  expected: { id: string; status: ReferralStatus; resultingAppointmentId: string | null },
  data: {
    status?: ReferralStatus;
    resultingAppointmentId?: string | null;
    noShowCount?: number;
    referringDoctorNotifiedAt?: Date;
    expiredAt?: Date;
    expiredReason?: ExpiryReason;
    cancelledReason?: string;
    declineReason?: ReferralDeclineReason;
    declineReasonNote?: string | null;
    expiryReminderSentAt?: Date | null;
  },
) {
  return db.referral.updateMany({
    where: {
      id: expected.id,
      status: expected.status,
      resultingAppointmentId: expected.resultingAppointmentId,
    },
    data,
  });
}

/**
 * Time-based expiry (issue #8): one conditional UPDATE moves every referral
 * that is still `pending` and has not changed since `cutoff` to `expired`.
 * Because the WHERE re-checks `status = 'pending'` in the same statement, a
 * patient accepting/declining at the same moment either wins (the row no
 * longer matches) or loses (the row is expired and their conditional update
 * matches nothing) — never both. Re-running it is a no-op.
 */
export function expireStalePendingReferrals(db: DbClient, cutoff: Date, now: Date) {
  return db.referral.updateMany({
    where: { status: 'pending', updatedAt: { lt: cutoff } },
    data: {
      status: 'expired',
      expiredAt: now,
      expiredReason: 'ttl',
      // Same seam as the no-show expiry: Phase 6 notifications read this to
      // tell the referring doctor their referral lapsed.
      referringDoctorNotifiedAt: now,
    },
  });
}

/**
 * Issue #506: count and oldest `updatedAt` of pending referrals whose last
 * state change is older than `cutoff`. Uses `updatedAt` for the same reason
 * the expiry sweep does: a referral returned to `pending` starts a fresh
 * waiting period. One aggregate query; no row identifiers leave the module.
 */
export function findStalePendingReferralStats(db: DbClient, cutoff: Date) {
  return db.referral.aggregate({
    where: { status: 'pending', updatedAt: { lt: cutoff } },
    _count: { _all: true },
    _min: { updatedAt: true },
  });
}

/**
 * Issue #534: pending referrals within the reminder window of their TTL
 * deadline that have not been reminded yet. `reminderCutoff` is
 * `now - (pendingTtlDays - expiryReminderDays)` — the same shape as the
 * expiry sweep's own cutoff, just a smaller delay — so a referral matches
 * here before it matches `expireStalePendingReferrals`, never after.
 */
export function listReferralsNeedingExpiryReminder(db: DbClient, reminderCutoff: Date) {
  return db.referral.findMany({
    where: { status: 'pending', updatedAt: { lt: reminderCutoff }, expiryReminderSentAt: null },
    select: { id: true, referringDoctor: { select: { userId: true } } },
  });
}

/**
 * One conditional UPDATE: only marks `expiryReminderSentAt` when the
 * referral is still pending and has not been reminded yet, so two
 * concurrent sweep runs can send at most one reminder between them.
 */
export function markExpiryReminderSent(db: DbClient, id: string, now: Date) {
  return db.referral.updateMany({
    where: { id, status: 'pending', expiryReminderSentAt: null },
    data: { expiryReminderSentAt: now },
  });
}

/** Admin ops (issue #68): reassign/cancel are single-row, guarded on the
 * expected status so two admins can't both act on the same stuck
 * referral. Only ever called from the referrals service with a status the
 * service has already authorised. */
export function updateReferralIfStatus(
  db: DbClient,
  id: string,
  expectedStatus: ReferralStatus | ReferralStatus[],
  data: {
    status?: ReferralStatus;
    targetDoctorId?: string;
    cancelledReason?: string;
  },
) {
  return db.referral.updateMany({
    where: { id, status: Array.isArray(expectedStatus) ? { in: expectedStatus } : expectedStatus },
    data,
  });
}

export function listReferralsForPatient(patientProfileId: string) {
  return prisma.referral.findMany({
    where: { patientProfileId },
    include: { sourceConsultation: true },
    orderBy: { createdAt: 'desc' },
  });
}

export function listReferralsCreatedBy(referringDoctorId: string, statuses?: ReferralStatus[]) {
  return prisma.referral.findMany({
    where: {
      referringDoctorId,
      ...(statuses ? { status: { in: statuses } } : {}),
    },
    orderBy: { createdAt: 'desc' },
  });
}

export function listIncomingReferrals(filters: {
  targetDoctorId: string;
  statuses?: ReferralStatus[];
  before?: { createdAt: Date; id: string };
  take: number;
}) {
  return prisma.referral.findMany({
    where: {
      targetDoctorId: filters.targetDoctorId,
      ...(filters.statuses ? { status: { in: filters.statuses } } : {}),
      ...(filters.before
        ? {
            OR: [
              { createdAt: { lt: filters.before.createdAt } },
              { createdAt: filters.before.createdAt, id: { lt: filters.before.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: filters.take,
  });
}

/** Duplicate-specialty guard (#66): any referral already hanging off this
 * consultation aimed at the same doctor or specialty. Matches ALL
 * statuses on purpose — a declined referral still means "we tried this". */
export function findByConsultationAndTarget(
  db: DbClient,
  sourceConsultationId: string,
  target: { targetDoctorId: string; targetSpecialtyId?: string | null },
) {
  return db.referral.findFirst({
    where: {
      sourceConsultationId,
      OR: [
        { targetDoctorId: target.targetDoctorId },
        ...(target.targetSpecialtyId ? [{ targetSpecialtyId: target.targetSpecialtyId }] : []),
      ],
    },
  });
}

/**
 * Issue #65: walk the ancestor chain of `fromReferralId` via its
 * parentReferralId links, nearest-first, bounded at `limit` hops. If the
 * last returned node still has a parent, the real chain is longer than
 * the bound — evaluateReferralLoop turns that into a hard rejection.
 *
 * A recursive CTE, not N round-trips: bounded depth lives in the query
 * itself, so a pathological chain can't fan out at the app layer.
 */
export async function findReferralAncestors(
  db: DbClient,
  fromReferralId: string | null,
  limit: number,
): Promise<ChainNode[]> {
  if (!fromReferralId) return [];
  const rows = await db.$queryRaw<
    {
      id: string;
      referringDoctorId: string;
      targetDoctorId: string;
      targetSpecialtyId: string | null;
      parentReferralId: string | null;
      depth: number;
    }[]
  >(Prisma.sql`
    WITH RECURSIVE referral_chain AS (
      SELECT
        r."id", r."referringDoctorId", r."targetDoctorId",
        r."targetSpecialtyId", r."parentReferralId", 1 AS depth
      FROM "Referral" r
      WHERE r."id" = ${fromReferralId}
      UNION ALL
      SELECT
        r."id", r."referringDoctorId", r."targetDoctorId",
        r."targetSpecialtyId", r."parentReferralId", c.depth + 1
      FROM "Referral" r
      JOIN referral_chain c ON r."id" = c."parentReferralId"
      WHERE c.depth < ${limit}
    )
    SELECT * FROM referral_chain ORDER BY depth
  `);
  return rows;
}

/** Lineage lookup for parentReferralId: the referral (if any) whose
 * appointment produced this consultation. */
export async function findParentReferralForConsultation(
  db: DbClient,
  sourceConsultationId: string,
): Promise<string | null> {
  const rows = await db.$queryRaw<{ referralId: string | null }[]>`
    SELECT a."referralId" AS "referralId"
    FROM "Consultation" c
    JOIN "Appointment" a ON a."id" = c."appointmentId"
    WHERE c."id" = ${sourceConsultationId}
  `;
  return rows[0]?.referralId ?? null;
}

/** Issue #68 + #339: stuck-referral / loop-flagged admin queues with
 * specialty and target-doctor filters. Every filter is optional; the
 * specialty filter skips referrals whose targetSpecialtyId is null
 * (named-doctor referrals). */
export function listAdminQueue(filters: {
  status?: ReferralStatus;
  createdBefore?: Date;
  loopFlagged?: boolean;
  targetSpecialtyId?: string;
  targetDoctorId?: string;
}) {
  const where: Prisma.ReferralWhereInput = {
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.createdBefore ? { createdAt: { lt: filters.createdBefore } } : {}),
    ...(filters.loopFlagged ? { loopFlaggedAt: { not: null } } : {}),
    ...(filters.targetSpecialtyId
      ? { targetSpecialtyId: filters.targetSpecialtyId }
      : {}),
    ...(filters.targetDoctorId
      ? { targetDoctorId: filters.targetDoctorId }
      : {}),
  };
  return prisma.referral.findMany({
    where,
    include: {
      sourceConsultation: { select: { id: true, outcome: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
}

export async function patientHasReferrals(patientProfileId: string): Promise<boolean> {
  return (await prisma.referral.findFirst({ where: { patientProfileId }, select: { id: true } })) !== null;
}

/** One keyset page of a patient's referrals (issue #336). Referral columns
 * only — snapshot notes, lineage and status come from this table directly. */
export function findReferralsPageForPatient(patientProfileId: string, cursor: string | undefined, take: number) {
  return prisma.referral.findMany({
    where: { patientProfileId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
}
