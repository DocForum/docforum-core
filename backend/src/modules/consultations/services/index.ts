// Consultations services — one write path for the Consultation record.
//
// Phase 2, issue #4 ("close a consultation exactly once") and Phase 3's
// minimal slice (issue #5's lineage host + issue #66's multi-referral
// endpoint) both create this row, so they share `createConsultation` below
// rather than each writing the table their own way. The routes that reach it
// (`POST /consultations`, `POST /appointments/:id/consultation`, and the
// orders module's consultation step) are three addresses for one operation,
// not three implementations.
import { Prisma, type ConsultationOutcome } from '@prisma/client';
import { config } from '../../../config';
import { prisma, runWithRlsBypassContext } from '../../../db/prisma-client';
import { HttpError } from '../../../http-error';
import { decryptField, encryptField } from '../../../utils/field-encryption';
import * as appointmentsService from '../../appointments/services';
import * as auditService from '../../audit/services';
import * as doctorsService from '../../doctors/services';
import * as patientsService from '../../patients/services';
import { paginate, type PatientExportSection } from '../../patients/services';
import * as consultationsRepo from '../repositories';
import * as referralsService from '../../referrals/services';
import type { ReferralTargetInput } from '../../referrals/services';
import { createFollowUpRequestForConsultation } from './follow-ups';

export * from './messages';
export * from './attachments';
export * from './follow-ups';
export * from './sign-off';

export interface ConsultationInput {
  appointmentId: string;
  /** Required by the close routes (`closeConsultationSchema`); optional here
   * only so the create route can open a record before sign-off (Phase 3's
   * referral slice, matching `POST /consultations`). */
  outcome?: ConsultationOutcome | null;
  notes?: string | null;
  /** Issue #63: optional suggested window for the follow-up request created
   * when `outcome` is `follow_up_needed`. Defaults to now → now + the
   * configured window length. */
  followUpWindowStart?: Date;
  followUpWindowEnd?: Date;
}

/**
 * Create (close) the consultation for the caller's own appointment, exactly
 * once.
 *
 * - The one-consultation-per-appointment guarantee is enforced at the DB
 *   level by `Consultation.appointmentId UNIQUE`, not by a check-then-write
 *   here. Two concurrent closes both reach the INSERT; exactly one commits,
 *   the loser gets P2002 and a 409 (docs/adr/0009).
 * - "Doctor-only, own-appointment-only" is enforced by reading the
 *   Appointment through appointmentsService (the only legal cross-module
 *   seam per AGENTS.md hard rule 4): that service returns null for an
 *   appointment that doesn't exist or isn't the caller's, and this service
 *   answers 404 either way so it never reveals that someone else's
 *   appointment exists.
 * - A consultation is recorded against a `completed` appointment — the visit
 *   that produced it has to have happened (Phase 3's referral precondition).
 * - Single-use in v1: no amendments/edits. That is an explicit open
 *   question (ROADMAP.md Phase 2), not an assumption we silently bake in.
 * - `notes` is clinical free text and is stored as an AES-256-GCM envelope
 *   (ARCHITECTURE.md §4.3 / §2 — Phase 8 issue #46), never plaintext, so
 *   every writer goes through here. The ciphertext is unsearchable by
 *   design; reads decrypt in the app layer.
 */
export async function createConsultation(actor: auditService.AuditActor, input: ConsultationInput) {
  if (!actor.userId) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');

  const appointment = await appointmentsService.getAppointmentForDoctor(actor.userId, input.appointmentId);
  if (!appointment) {
    throw new HttpError('APPOINTMENT_NOT_FOUND', 'Appointment not found.');
  }
  if (appointment.status !== 'completed') {
    throw new HttpError('CONSULTATION_APPOINTMENT_NOT_COMPLETED', 'A consultation is recorded against a completed appointment.');
  }

  const notes = input.notes ?? null;
  const notesCiphertext = notes === null ? null : (encryptField(notes) ?? null);

  const followUpWindowStart = input.followUpWindowStart ?? new Date();
  const followUpWindowEnd =
    input.followUpWindowEnd ??
    new Date(
      followUpWindowStart.getTime() + config.consultations.followUpWindowDays * 24 * 60 * 60 * 1000,
    );

  let consultation;
  let returnNotes: string | null = null;
  try {
    const outcome = input.outcome ?? null;

    const result = await prisma.$transaction(async (tx) => {
      const existing = await consultationsRepo.findConsultationByAppointmentId(tx, input.appointmentId);
      if (existing) {
        if (existing.outcome !== null) {
          throw new HttpError('CONSULTATION_ALREADY_CLOSED', 'A consultation for this appointment has already been closed.');
        }

        const updateData: { outcome: ConsultationOutcome; notes?: string | null } = {
          outcome: (outcome ?? existing.outcome) as ConsultationOutcome,
        };

        if (input.notes !== undefined) {
          updateData.notes = input.notes === null ? null : (encryptField(input.notes) ?? null);
        }

        if (outcome !== null) {
          const updated = await consultationsRepo.closeOpenConsultation(tx, { appointmentId: input.appointmentId }, updateData);
          if (!updated) {
            throw new HttpError('CONSULTATION_ALREADY_CLOSED', 'A consultation for this appointment has already been closed.');
          }

          await auditService.record(tx, actor, {
            entityType: 'Consultation',
            entityId: updated.id,
            action: 'consultation.closed',
            fromState: null,
            toState: updated.outcome,
            metadata: { appointmentId: updated.appointmentId },
          });

          if (updated.outcome === 'follow_up_needed') {
            await createFollowUpRequestForConsultation(tx, {
              consultationId: updated.id,
              doctorProfileId: appointment.doctorProfileId,
              patientProfileId: appointment.patientProfileId,
              notesCiphertext: updated.notes,
              windowStart: followUpWindowStart,
              windowEnd: followUpWindowEnd,
            });
          }

          const plaintextNotes = (input.notes ?? (updated.notes ? decryptField(updated.notes) : null)) ?? null;

          return { record: updated, plaintextNotes };
        } else {
          let updatedRecord = existing;
          if (updateData.notes !== undefined) {
            updatedRecord = await tx.consultation.update({
              where: { appointmentId: input.appointmentId },
              data: { notes: updateData.notes },
            });
          }
          const plaintextNotes = (input.notes ?? (updatedRecord.notes ? decryptField(updatedRecord.notes) : null)) ?? null;

          return { record: updatedRecord, plaintextNotes };
        }
      }

      const record = await consultationsRepo.createConsultation(tx, {
        appointmentId: input.appointmentId,
        outcome,
        notes: notesCiphertext,
      });

      // Phase 8 audit trail (issue #43): the state change and its event commit
      // together, so an event exists iff the consultation was actually closed.
      if (record.outcome !== null) {
        await auditService.record(tx, actor, {
          entityType: 'Consultation',
          entityId: record.id,
          action: 'consultation.closed',
          fromState: null,
          toState: record.outcome,
          metadata: { appointmentId: record.appointmentId },
        });
      }

      // Issue #63: a follow-up outcome produces a bookable request in the
      // same transaction — the close and the request exist together or not
      // at all.
      if (record.outcome === 'follow_up_needed') {
        await createFollowUpRequestForConsultation(tx, {
          consultationId: record.id,
          doctorProfileId: appointment.doctorProfileId,
          patientProfileId: appointment.patientProfileId,
          notesCiphertext,
          windowStart: followUpWindowStart,
          windowEnd: followUpWindowEnd,
        });
      }

      return { record, plaintextNotes: notes };
    });

    consultation = result.record;
    returnNotes = result.plaintextNotes;
  } catch (err) {
    // The DB unique constraint is the actual guarantee; translate the race's
    // loser into a 409 rather than a 500.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new HttpError('CONSULTATION_ALREADY_CLOSED', 'A consultation for this appointment has already been closed.');
    }
    throw err;
  }

  // The caller just wrote these notes, so hand them back in plaintext rather
  // than leaking the stored ciphertext envelope.
  return {
    consultation: {
      ...consultation,
      notes: returnNotes,
      addenda: (consultation as unknown as { addenda?: unknown[] }).addenda ?? [],
    },
    appointment,
  };
}

export function encodeConsultationCursor(consultation: { createdAt: Date; id: string }): string {
  return Buffer.from(`${consultation.createdAt.toISOString()}|${consultation.id}`, 'utf8').toString('base64url');
}

export function decodeConsultationCursor(cursor: string): { createdAt: Date; id: string } {
  const raw = Buffer.from(cursor, 'base64url').toString('utf8');
  const separator = raw.indexOf('|');
  const createdAt = new Date(raw.slice(0, separator));
  const id = raw.slice(separator + 1);
  if (separator < 1 || Number.isNaN(createdAt.getTime()) || !id) {
    throw new HttpError('INVALID_CURSOR', 'Invalid cursor.');
  }
  return { createdAt, id };
}

export interface ListConsultationsFilters {
  patientProfileId?: string;
  limit?: number;
  cursor?: string;
}

export async function listMyConsultations(userId: string, filters: ListConsultationsFilters) {
  const limit = filters.limit ?? 20;
  // Issue #476: page by the (possibly dependent's) patient profile id through
  // the appointment relation, instead of first loading every appointment the
  // caller has ever had. resolveActingProfile still keeps the guardian path
  // (an ended guardianship throws here, same as before).
  const patientProfile = await patientsService.resolveActingProfile(userId, filters.patientProfileId);

  const before = filters.cursor ? decodeConsultationCursor(filters.cursor) : undefined;
  const rows = await consultationsRepo.findConsultationsPageForProfile(prisma, {
    patientProfileId: patientProfile.id,
    before,
    take: limit + 1,
  });

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;

  if (pageRows.length === 0) {
    return { items: [], nextCursor: null };
  }

  // One query for context (date, doctor) on just this page's appointments,
  // not the caller's full history.
  const appointmentMap = await appointmentsService.getAppointmentContextsByIds(
    pageRows.map((r) => r.appointmentId),
  );

  const doctorIds = [...new Set(pageRows.map((r) => appointmentMap.get(r.appointmentId)!.doctorProfileId))];
  const doctorSummaries = await doctorsService.getDoctorSummariesByIds(doctorIds);

  const items = pageRows.map((row) => {
    const ctx = appointmentMap.get(row.appointmentId)!;
    return {
      id: row.id,
      appointmentId: row.appointmentId,
      date: ctx.date.toISOString(),
      doctorName: doctorSummaries.get(ctx.doctorProfileId)?.fullName ?? 'Unknown Doctor',
      outcome: row.outcome,
      createdAt: row.createdAt.toISOString(),
    };
  });

  const last = pageRows.at(-1);
  return {
    items,
    nextCursor: hasMore && last ? encodeConsultationCursor(last) : null,
  };
}

export async function listDoctorConsultations(userId: string, filters: ListConsultationsFilters) {
  const limit = filters.limit ?? 20;
  // Issue #476: page by the doctor profile id through the appointment
  // relation, instead of first loading every appointment the doctor has
  // ever had.
  const doctorProfile = await doctorsService.getMyDoctorProfile(userId);

  const before = filters.cursor ? decodeConsultationCursor(filters.cursor) : undefined;
  const rows = await consultationsRepo.findConsultationsPageForProfile(prisma, {
    doctorProfileId: doctorProfile.id,
    before,
    take: limit + 1,
  });

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;

  if (pageRows.length === 0) {
    return { items: [], nextCursor: null };
  }

  const appointmentMap = await appointmentsService.getAppointmentContextsByIds(
    pageRows.map((r) => r.appointmentId),
  );

  const patientIds = [...new Set(pageRows.map((r) => appointmentMap.get(r.appointmentId)!.patientProfileId))];
  const patientSummaries = await patientsService.getPatientSummariesByIds(patientIds);

  const items = pageRows.map((row) => {
    const ctx = appointmentMap.get(row.appointmentId)!;
    return {
      id: row.id,
      appointmentId: row.appointmentId,
      date: ctx.date.toISOString(),
      patientName: patientSummaries.get(ctx.patientProfileId)?.fullName ?? 'Deleted patient',
      outcome: row.outcome,
      createdAt: row.createdAt.toISOString(),
    };
  });

  const last = pageRows.at(-1);
  return {
    items,
    nextCursor: hasMore && last ? encodeConsultationCursor(last) : null,
  };
}

/** Service-to-service read for modules that hang records off a consultation
 * (orders: prescriptions, lab orders). Returns the stored row as-is — callers
 * outside this module never touch `Consultation` themselves (AGENTS.md hard
 * rule 4). */
export async function getConsultationRecord(consultationId: string) {
  const consultation = await consultationsRepo.findConsultationById(prisma, consultationId);
  if (!consultation) throw new HttpError('CONSULTATION_NOT_FOUND', 'Consultation not found.');
  return consultation;
}

/**
 * Issue #10: the state rule for hanging a prescription or lab order off a
 * consultation. A consultation is orderable while it is open (no `outcome`
 * yet — "active") or after sign-off ("completed"), as long as the visit
 * behind it actually happened: its appointment must be `completed`. The
 * close routes already refuse to create a consultation for anything else,
 * so this is the last line of defence for rows that reached the table
 * another way (or an appointment that is not in the state the record
 * claims). Callers check *who* is asking first, so a stranger learns
 * nothing about the consultation's state from this 409.
 */
export function assertConsultationAcceptsOrders(consultation: { appointment: { status: string } | null }) {
  if (!consultation.appointment || consultation.appointment.status !== 'completed') {
    throw new HttpError('ORDERS_REQUIRE_COMPLETED_CONSULTATION', 'Orders can only be issued from a consultation whose appointment is completed.');
  }
}

/** Visible to the treating doctor and the patient of the underlying
 * appointment — nothing wider in v1. Issue #305: an active guardian reads a
 * dependent's consultation by naming the dependent in `patientProfileId`,
 * authorised through patientsService.resolveActingProfile (never by trusting
 * the query parameter). `notes` is decrypted for the reader; the stored
 * ciphertext never leaves this module. */
export async function getConsultation(userId: string, consultationId: string, patientProfileId?: string) {
  // Resolve first: a revoked guardianship also makes RLS hide the
  // consultation from this caller, so checking only after the read would
  // answer a generic 404 instead of GUARDIANSHIP_INACTIVE.
  const actingPatient = patientProfileId
    ? await patientsService.resolveActingProfile(userId, patientProfileId)
    : null;
  const consultation = await consultationsRepo.findConsultationById(prisma, consultationId);
  if (!consultation) throw new HttpError('CONSULTATION_NOT_FOUND', 'Consultation not found.');

  if (consultation.appointment) {
    const addenda = consultation.addenda.map((addendum) => ({
      id: addendum.id,
      authorUserId: addendum.authorUserId,
      body: decryptField(addendum.body) ?? '',
      createdAt: addendum.createdAt,
    }));
    const doctor = await doctorsService.getMyDoctorProfile(userId).catch(() => null);
    if (doctor && doctor.id === consultation.appointment.doctorProfileId) {
      auditService.recordAccess({
        accessedBy: userId,
        patientProfileId: consultation.appointment.patientProfileId,
        entityType: 'Consultation',
        entityId: consultation.id,
        route: 'GET /consultations/:consultationId',
        detail: 'consultation detail read',
      });
      return { ...consultation, notes: decryptField(consultation.notes), addenda };
    }
    // With no profile named, fall back to the caller's own profile so the
    // long-standing self-read (and doctor read) stays unchanged. Naming one
    // goes through resolveActingProfile: an ended guardianship throws
    // GUARDIANSHIP_INACTIVE here, before any notes are decrypted.
    const patient = actingPatient ?? await patientsService.getMyPatientProfile(userId).catch(() => null);
    if (patient && patient.id === consultation.appointment.patientProfileId) {
      auditService.recordAccess({
        accessedBy: userId,
        patientProfileId: patient.id,
        entityType: 'Consultation',
        entityId: consultation.id,
        route: 'GET /consultations/:consultationId',
        detail: patient.userId === null ? 'consultation detail read (guardian)' : 'consultation detail read',
      });
      return { ...consultation, notes: decryptField(consultation.notes), addenda };
    }
  }
  throw new HttpError('CONSULTATION_FORBIDDEN', 'You do not have access to this consultation.');
}

/**
 * POST /consultations/:id/referrals (issue #66): multiple simultaneous
 * referrals from one consultation, atomically. Delegates to the
 * referrals service — the referral write surface lives there; this is a
 * service-to-service call across the module boundary, never a repository
 * import.
 */
export async function createReferrals(
  userId: string,
  consultationId: string,
  targets: ReferralTargetInput[],
) {
  return referralsService.createReferralBatch(userId, consultationId, targets);
}

/**
 * Account-deletion retention hold (Phase 8, issue #41, docs/adr/0010): a
 * patient with a consultation or a follow-up request has clinical records
 * this module must keep. The appointments hold already covers every
 * consultation, but the negative dependency is made explicit here so a later
 * change to appointment retention cannot orphan a note or thread. Runs under
 * the RLS bypass role because the purge job has no request identity.
 */
export async function hasClinicalRecordsForPatient(patientProfileId: string): Promise<boolean> {
  return runWithRlsBypassContext(async () => {
    const consultation = await prisma.consultation.findFirst({
      where: { appointment: { patientProfileId } },
      select: { id: true },
    });
    if (consultation) return true;
    const followUp = await prisma.followUpRequest.findFirst({
      where: { patientProfileId },
      select: { id: true },
    });
    return followUp !== null;
  });
}

/** This module's contribution to the patient data export (issue #40): the
 * consultation note, its addenda, the async thread and the follow-up request.
 * Right of access has to cover PHI this module stores, not just the note. */
export const consultationsExportSection: PatientExportSection = {
  name: 'consultations',
  version: 1,
  pages(subject, pageSize) {
    return paginate(
      pageSize,
      (cursor, take) => consultationsRepo.findConsultationsPageForPatient(subject.patientProfileId, cursor, take),
      (rows) =>
        rows.map((row) => ({
          id: row.id,
          appointmentId: row.appointmentId,
          outcome: row.outcome,
          notes: decryptField(row.notes) ?? null,
          signedAt: row.signedAt,
          createdAt: row.createdAt,
          addenda: row.addenda.map((addendum) => ({
            id: addendum.id,
            body: decryptField(addendum.body) ?? '',
            createdAt: addendum.createdAt,
          })),
          messages: row.messages.map((message) => ({
            id: message.id,
            senderRole: message.senderRole,
            body: decryptField(message.body) ?? '',
            createdAt: message.createdAt,
            attachments: message.attachments.map((attachment) => ({
              id: attachment.id,
              fileName: attachment.fileName,
              contentType: attachment.contentType,
              sizeBytes: attachment.sizeBytes,
              createdAt: attachment.createdAt,
            })),
          })),
          followUp: row.followUp
            ? {
                id: row.followUp.id,
                windowStart: row.followUp.windowStart,
                windowEnd: row.followUp.windowEnd,
                status: row.followUp.status,
                intakeFormId: row.followUp.intakeFormId,
              }
            : null,
        })),
    );
  },
};
