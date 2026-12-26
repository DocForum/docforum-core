// Referral expiry job (issue #8): a pending referral older than the TTL is
// expired (reason `ttl`, distinct from declined), fresh/accepted/declined ones
// are left alone, and the sweep is idempotent. The lists additionally report
// the derived `expiresAt` for pending referrals (issue #361), and stop doing so
// once the sweep has run. Port 5455.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import EmbeddedPostgres from 'embedded-postgres';
import {
  acceptReferral,
  consultationRitual,
  createReferral,
  generateSlots,
  installEmailCapture,
  makeDoctor,
  makePatient,
  makeSpecialty,
  resetEmailSenderFixture,
} from './helpers/fixtures.mjs';

const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 5455;
const runId = Date.now();
const DAY_MS = 24 * 60 * 60 * 1000;

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docforum-test-pg-'));
const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'docforum',
  password: 'docforum',
  port: PORT,
  persistent: false,
});
const databaseUrl = `postgresql://docforum:docforum@localhost:${PORT}/docforum_test`;

describe('referral expiry job', () => {
  let app: ReturnType<typeof import('../../src/app.js').createApp>;
  let prisma: typeof import('../../src/db/prisma-client.js').prisma;
  let expireStaleReferrals: typeof import('../../src/modules/referrals/services/index.js').expireStaleReferrals;
  let sendExpiryReminders: typeof import('../../src/modules/referrals/services/index.js').sendExpiryReminders;
  let ttlDays: number;
  let reminderDays: number;
  const emailedTokens = new Map<string, string>();
  let doctorA: Awaited<ReturnType<typeof makeDoctor>>;
  let doctorB: Awaited<ReturnType<typeof makeDoctor>>;
  let patient: Awaited<ReturnType<typeof makePatient>>;

  beforeAll(async () => {
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('docforum_test');
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: BACKEND_ROOT,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
      shell: process.platform === 'win32',
    });
    process.env.DATABASE_URL = databaseUrl;

    const appModule = await import('../../src/app.js');
    const dbModule = await import('../../src/db/prisma-client.js');
    const configModule = await import('../../src/config/index.js');
    const referralsService = await import('../../src/modules/referrals/services/index.js');
    app = appModule.createApp();
    prisma = dbModule.prisma;
    expireStaleReferrals = referralsService.expireStaleReferrals;
    sendExpiryReminders = referralsService.sendExpiryReminders;
    ttlDays = configModule.config.referrals.pendingTtlDays;
    reminderDays = configModule.config.referrals.expiryReminderDays;

    await installEmailCapture(emailedTokens);
    const specialtyId = await makeSpecialty(prisma, `Cardiology ${runId}`);
    doctorA = await makeDoctor(app, prisma, emailedTokens, runId, { specialtyId });
    doctorB = await makeDoctor(app, prisma, emailedTokens, runId, { specialtyId });
    patient = await makePatient(app, emailedTokens, runId);
  });

  afterAll(async () => {
    await resetEmailSenderFixture();
    await prisma?.$disconnect();
    await pg.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  async function newReferral() {
    const { consultationId } = await consultationRitual(app, patient as never, doctorA as never);
    const created = await createReferral(app, doctorA, {
      sourceConsultationId: consultationId,
      targetDoctorId: doctorB.profileId,
      snapshotNotes: 'expiry fixture',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    return created.body.id as string;
  }

  /** Make a referral look `days` old without waiting. */
  async function age(referralId: string, days: number) {
    await prisma.referral.update({
      where: { id: referralId },
      data: { updatedAt: new Date(Date.now() - days * DAY_MS) },
    });
  }

  it('expires a pending referral older than the TTL, as `expired`/`ttl` (not declined)', async () => {
    const id = await newReferral();
    await age(id, ttlDays + 1);

    const { expired } = await expireStaleReferrals();
    expect(expired).toBeGreaterThanOrEqual(1);

    const row = await prisma.referral.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('expired');
    expect(row.status).not.toBe('declined');
    expect(row.expiredReason).toBe('ttl');
    expect(row.expiredAt).not.toBeNull();
    expect(row.referringDoctorNotifiedAt).not.toBeNull();
    expect(row.snapshotNotes).toBe('expiry fixture'); // snapshot untouched
  });

  it('leaves a recent pending referral alone', async () => {
    const id = await newReferral();
    await age(id, ttlDays - 1);

    await expireStaleReferrals();

    const row = await prisma.referral.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('pending');
    expect(row.expiredAt).toBeNull();
    expect(row.expiredReason).toBeNull();
  });

  it('never touches accepted or declined referrals, however old', async () => {
    const acceptedId = await newReferral();
    const slots = await generateSlots(app, doctorB, 1);
    const accepted = await acceptReferral(app, patient, acceptedId, slots[0]);
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);

    const declinedId = await newReferral();
    const declined = await request(app)
      .post(`/referrals/${declinedId}/decline`)
      .set('Authorization', `Bearer ${patient.accessToken}`);
    expect(declined.status).toBe(200);

    await age(acceptedId, ttlDays + 30);
    await age(declinedId, ttlDays + 30);

    await expireStaleReferrals();

    expect((await prisma.referral.findUniqueOrThrow({ where: { id: acceptedId } })).status).toBe('accepted');
    const stillDeclined = await prisma.referral.findUniqueOrThrow({ where: { id: declinedId } });
    expect(stillDeclined.status).toBe('declined');
    expect(stillDeclined.expiredReason).toBeNull();
  });

  it('is idempotent: a second sweep expires nothing more', async () => {
    const id = await newReferral();
    await age(id, ttlDays + 1);

    const first = await expireStaleReferrals();
    expect(first.expired).toBeGreaterThanOrEqual(1);
    const second = await expireStaleReferrals();
    expect(second.expired).toBe(0);
    expect((await prisma.referral.findUniqueOrThrow({ where: { id } })).status).toBe('expired');
  });

  it('an expired referral can no longer be accepted', async () => {
    const id = await newReferral();
    await age(id, ttlDays + 1);
    await expireStaleReferrals();

    const slots = await generateSlots(app, doctorB, 1);
    const res = await acceptReferral(app, patient, id, slots[0]);
    expect(res.status).toBe(409);
  });

  // Issue #361: the deadline is reported, not just enforced. Same TTL the
  // sweep just used, read off the real API responses for both lists.
  it('reports the derived expiresAt on the patient and referring-doctor lists', async () => {
    const id = await newReferral();
    const ttlMs = ttlDays * DAY_MS;
    type Row = {
      id: string;
      status: string;
      updatedAt: string;
      expiresAt: string | null;
      expiredAt: string | null;
    };

    const mine = await request(app)
      .get('/referrals/mine')
      .set('Authorization', `Bearer ${patient.accessToken}`);
    expect(mine.status).toBe(200);
    const patientRow: Row = mine.body.referrals.find((row: Row) => row.id === id);
    expect(patientRow, JSON.stringify(mine.body.referrals.map((r: Row) => r.id))).toBeTruthy();
    expect(new Date(patientRow.expiresAt!).getTime() - new Date(patientRow.updatedAt).getTime()).toBe(ttlMs);
    // The grouped view is built from the same rows, so it carries the field too.
    const groupedRows = Object.values(mine.body.groupedByConsultation as Record<string, Row[]>).flat();
    expect(groupedRows.find((row: Row) => row.id === id)?.expiresAt).toBe(patientRow.expiresAt);

    const created = await request(app)
      .get('/referrals/created')
      .set('Authorization', `Bearer ${doctorA.accessToken}`);
    expect(created.status).toBe(200);
    const referringRow: Row = created.body.find((row: Row) => row.id === id);
    expect(referringRow).toBeTruthy();
    expect(new Date(referringRow.expiresAt!).getTime() - new Date(referringRow.updatedAt).getTime()).toBe(ttlMs);

    // The sweep that expires the row also removes the deadline: `expiresAt`
    // describes a pending referral's future, not a terminal one's past.
    await age(id, ttlDays + 1);
    await expireStaleReferrals();

    const after = await request(app)
      .get('/referrals/mine')
      .set('Authorization', `Bearer ${patient.accessToken}`);
    const expiredRow: Row = after.body.referrals.find((row: Row) => row.id === id);
    expect(expiredRow.status).toBe('expired');
    expect(expiredRow.expiresAt).toBeNull();
    expect(expiredRow.expiredAt ?? null).not.toBeNull();
  });

  // Issue #534: a reminder before the deadline, sent once.
  describe('expiry reminder', () => {
    it('reminds once when a pending referral is within the reminder window', async () => {
      const id = await newReferral();
      await age(id, ttlDays - reminderDays + 1);

      const { reminded } = await sendExpiryReminders();
      expect(reminded).toBeGreaterThanOrEqual(1);

      const row = await prisma.referral.findUniqueOrThrow({ where: { id } });
      expect(row.expiryReminderSentAt).not.toBeNull();
      expect(row.status).toBe('pending');

      const notification = await prisma.notification.findFirst({
        where: { userId: doctorA.userId, type: 'referral_updated' },
        orderBy: { createdAt: 'desc' },
      });
      expect(notification).not.toBeNull();
      expect((notification!.payload as { referralId: string }).referralId).toBe(id);

      const second = await sendExpiryReminders();
      expect(second.reminded).toBe(0);
    });

    it('does not remind a referral still outside the reminder window', async () => {
      const id = await newReferral();
      await age(id, ttlDays - reminderDays - 1);

      await sendExpiryReminders();

      const row = await prisma.referral.findUniqueOrThrow({ where: { id } });
      expect(row.expiryReminderSentAt).toBeNull();
    });

    it('never reminds an accepted referral, however old', async () => {
      const id = await newReferral();
      const slots = await generateSlots(app, doctorB, 1);
      const accepted = await acceptReferral(app, patient, id, slots[0]);
      expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);

      await prisma.referral.update({ where: { id }, data: { updatedAt: new Date(Date.now() - (ttlDays + 30) * DAY_MS) } });
      await sendExpiryReminders();

      const row = await prisma.referral.findUniqueOrThrow({ where: { id } });
      expect(row.expiryReminderSentAt).toBeNull();
    });

    it('resets the marker when a cascade returns the referral to pending, earning a new reminder', async () => {
      const id = await newReferral();
      const slots = await generateSlots(app, doctorB, 1);
      const accepted = await acceptReferral(app, patient, id, slots[0]);
      expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
      const appointmentId = accepted.body.resultingAppointmentId as string;

      await age(id, ttlDays - reminderDays + 1);
      await prisma.referral.update({ where: { id }, data: { expiryReminderSentAt: new Date() } });

      const cancel = await request(app)
        .patch(`/appointments/${appointmentId}/status`)
        .set('Authorization', `Bearer ${doctorB.accessToken}`)
        .send({ status: 'cancelled' });
      expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);

      const row = await prisma.referral.findUniqueOrThrow({ where: { id } });
      expect(row.status).toBe('pending');
      expect(row.expiryReminderSentAt).toBeNull();

      await age(id, ttlDays - reminderDays + 1);
      const { reminded } = await sendExpiryReminders();
      expect(reminded).toBeGreaterThanOrEqual(1);
    });
  });
});
