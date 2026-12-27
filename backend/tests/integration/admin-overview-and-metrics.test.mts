// Integration tests for admin overview and success-metrics endpoints
// (Phase 8, issue #359).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import EmbeddedPostgres from 'embedded-postgres';
import {
  appointmentFactory,
  availabilitySlotFactory,
  doctorProfileFactory,
  referralFactory,
  userFactory,
} from '../factories/index.js';

const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 5489;
const runId = Date.now();

const FIXED_NOW = new Date('2026-10-23T12:00:00.000Z');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docforum-admin-metrics-pg-'));
const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'docforum',
  password: 'docforum',
  port: PORT,
  persistent: false,
  initdbFlags: ['--encoding=UTF8'],
});
const databaseUrl = `postgresql://docforum:docforum@localhost:${PORT}/docforum_admin_metrics_test`;
process.env.DATABASE_URL = databaseUrl;

type App = ReturnType<typeof import('../../src/app.js').createApp>;
type Prisma = typeof import('../../src/db/prisma-client.js').prisma;

const emailedTokens = new Map<string, string>();

describe('admin overview and success metrics endpoints (issue #359)', () => {
  let app: App;
  let prisma: Prisma;
  let resetAdminOverviewCache: typeof import('../../src/admin-overview-sections.js').resetAdminOverviewCache;
  let fixtures: typeof import('./helpers/fixtures.mjs');

  let adminToken: string;
  let patientToken: string;
  let doctorToken: string;
  let testPatientProfileId: string;
  let testDoctorProfileId: string;

  beforeAll(async () => {
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('docforum_admin_metrics_test');

    execFileSync(
      process.execPath,
      [path.join(BACKEND_ROOT, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'],
      { cwd: BACKEND_ROOT, env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: 'pipe' },
    );

    const appModule = await import('../../src/app.js');
    const dbModule = await import('../../src/db/prisma-client.js');
    const overviewModule = await import('../../src/admin-overview-sections.js');
    fixtures = (await import('./helpers/fixtures.mjs')) as any;

    app = appModule.createApp();
    prisma = dbModule.prisma;
    resetAdminOverviewCache = overviewModule.resetAdminOverviewCache;
    await fixtures.installEmailCapture(emailedTokens);

    // Freeze the clock for deterministic overview age and interval metrics
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(FIXED_NOW);

    const admin = await fixtures.makeAdmin(app, prisma, emailedTokens, runId);
    adminToken = admin.accessToken;

    const patient = await fixtures.makePatient(app, emailedTokens, runId);
    patientToken = patient.accessToken;
    testPatientProfileId = patient.profileId;

    const doctor = await fixtures.makeDoctor(app, prisma, emailedTokens, runId);
    doctorToken = doctor.accessToken;
    testDoctorProfileId = doctor.profileId;
  }, 120_000);

  afterAll(async () => {
    vi.useRealTimers();
    await fixtures.resetEmailSenderFixture();
    await pg.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  describe('access control (admin authorization)', () => {
    it('protects GET /admin/overview: 401 for anonymous, 403 for non-admins, 200 for admin', async () => {
      const anonRes = await request(app).get('/admin/overview');
      expect(anonRes.status).toBe(401);

      const patientRes = await request(app)
        .get('/admin/overview')
        .set('Authorization', `Bearer ${patientToken}`);
      expect(patientRes.status).toBe(403);

      const doctorRes = await request(app)
        .get('/admin/overview')
        .set('Authorization', `Bearer ${doctorToken}`);
      expect(doctorRes.status).toBe(403);

      const adminRes = await request(app)
        .get('/admin/overview')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(adminRes.status).toBe(200);
    });

    it('protects GET /admin/metrics: 401 for anonymous, 403 for non-admins, 200 for admin', async () => {
      const validQuery = 'from=2026-09-01T00:00:00.000Z&to=2026-09-15T00:00:00.000Z';

      const anonRes = await request(app).get(`/admin/metrics?${validQuery}`);
      expect(anonRes.status).toBe(401);

      const patientRes = await request(app)
        .get(`/admin/metrics?${validQuery}`)
        .set('Authorization', `Bearer ${patientToken}`);
      expect(patientRes.status).toBe(403);

      const doctorRes = await request(app)
        .get(`/admin/metrics?${validQuery}`)
        .set('Authorization', `Bearer ${doctorToken}`);
      expect(doctorRes.status).toBe(403);

      const adminRes = await request(app)
        .get(`/admin/metrics?${validQuery}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(adminRes.status).toBe(200);
    });
  });

  describe('GET /admin/metrics query parameter validation', () => {
    it('rejects requests missing from or to with 400', async () => {
      const noFromRes = await request(app)
        .get('/admin/metrics?to=2026-09-15T00:00:00.000Z')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(noFromRes.status).toBe(400);

      const noToRes = await request(app)
        .get('/admin/metrics?from=2026-09-01T00:00:00.000Z')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(noToRes.status).toBe(400);
    });

    it('rejects dates without offset/time with 400', async () => {
      const badFormatRes = await request(app)
        .get('/admin/metrics?from=2026-09-01&to=2026-09-15')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(badFormatRes.status).toBe(400);
    });

    it('rejects from >= to with 400', async () => {
      const invertedRes = await request(app)
        .get('/admin/metrics?from=2026-09-15T00:00:00.000Z&to=2026-09-01T00:00:00.000Z')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(invertedRes.status).toBe(400);

      const equalRes = await request(app)
        .get('/admin/metrics?from=2026-09-01T00:00:00.000Z&to=2026-09-01T00:00:00.000Z')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(equalRes.status).toBe(400);
    });

    it('rejects ranges exceeding 366 days with 400', async () => {
      const tooWideRes = await request(app)
        .get('/admin/metrics?from=2025-01-01T00:00:00.000Z&to=2026-02-02T00:00:00.000Z')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(tooWideRes.status).toBe(400);
    });

    it('rejects an unknown bucket value with 400', async () => {
      const res = await request(app)
        .get('/admin/metrics?from=2026-09-01T00:00:00.000Z&to=2026-09-15T00:00:00.000Z&bucket=day')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(400);
    });
  });

  describe('GET /admin/overview', () => {
    it('returns empty queue counts and oldestAgeSeconds: null when queue is empty', async () => {
      const res = await request(app)
        .get('/admin/overview')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.generatedAt).toBe(FIXED_NOW.toISOString());
      expect(res.body.sections).toBeInstanceOf(Array);

      const docSection = res.body.sections.find((s: any) => s.key === 'doctor-verification');
      expect(docSection).toBeDefined();
      expect(docSection).toEqual({
        key: 'doctor-verification',
        label: 'Doctors awaiting verification',
        status: 'ok',
        count: 0,
        oldestAgeSeconds: null,
        drillDownPath: '/doctors?verificationStatus=pending',
      });

      const referralSection = res.body.sections.find((s: any) => s.key === 'referrals-pending-too-long');
      expect(referralSection).toEqual({
        key: 'referrals-pending-too-long',
        label: 'Referrals pending too long',
        status: 'ok',
        count: 0,
        oldestAgeSeconds: null,
        drillDownPath: '/admin/referrals?status=pending',
      });

      const disputeSection = res.body.sections.find((s: any) => s.key === 'open-order-disputes');
      expect(disputeSection).toEqual({
        key: 'open-order-disputes',
        label: 'Open order disputes',
        status: 'ok',
        count: 0,
        oldestAgeSeconds: null,
        drillDownPath: '/admin/disputes',
      });

      const stuckFundingSection = res.body.sections.find((s: any) => s.key === 'payments-stuck-funding');
      expect(stuckFundingSection).toEqual({
        key: 'payments-stuck-funding',
        label: 'Payment intents stuck in funding',
        status: 'ok',
        count: 0,
        oldestAgeSeconds: null,
        drillDownPath: '/payments/intents?status=funding',
      });

      const expiredPreparedSection = res.body.sections.find((s: any) => s.key === 'payments-stuck-awaiting-signature');
      expect(expiredPreparedSection).toEqual({
        key: 'payments-stuck-awaiting-signature',
        label: 'Payment intents past signature window',
        status: 'ok',
        count: 0,
        oldestAgeSeconds: null,
        drillDownPath: '/payments/intents?status=awaiting_signature',
      });
    });

    it('calculates queue count and oldest waiting item age correctly and leaks no PHI', async () => {
      // Advance fake time by 2 minutes (past 60s cache TTL, well within 15m JWT validity)
      const overviewTime = new Date(FIXED_NOW.getTime() + 120_000);
      vi.setSystemTime(overviewTime);

      // Create user and doctor profiles directly
      // Doctor 1: pending, created 2 hours ago (7200 seconds ago)
      const secretDoctorName = 'Dr. Hidden Identity Sensitive';
      const secretDoctorEmail = 'secret-doctor-phi@example.com';
      const u1 = await prisma.user.create({
        data: userFactory({ email: secretDoctorEmail, role: 'doctor' }),
      });
      await prisma.doctorProfile.create({
        data: {
          ...doctorProfileFactory(u1.id, {
            fullName: secretDoctorName,
            verificationStatus: 'pending',
          }),
          createdAt: new Date(overviewTime.getTime() - 7200 * 1000), // 2 hours before overviewTime
        },
      });

      // Doctor 2: pending, created 30 minutes ago (1800 seconds ago)
      const u2 = await prisma.user.create({
        data: userFactory({ role: 'doctor' }),
      });
      await prisma.doctorProfile.create({
        data: {
          ...doctorProfileFactory(u2.id, {
            verificationStatus: 'pending',
          }),
          createdAt: new Date(overviewTime.getTime() - 1800 * 1000), // 30 mins before overviewTime
        },
      });

      // Doctor 3: already verified (should NOT be counted in pending queue)
      const u3 = await prisma.user.create({
        data: userFactory({ role: 'doctor' }),
      });
      await prisma.doctorProfile.create({
        data: {
          ...doctorProfileFactory(u3.id, {
            verificationStatus: 'verified',
          }),
          createdAt: new Date(overviewTime.getTime() - 3600 * 1000),
        },
      });

      // Doctor 4: rejected (should NOT be counted in pending queue)
      const u4 = await prisma.user.create({
        data: userFactory({ role: 'doctor' }),
      });
      await prisma.doctorProfile.create({
        data: {
          ...doctorProfileFactory(u4.id, {
            verificationStatus: 'rejected',
          }),
          createdAt: new Date(overviewTime.getTime() - 3600 * 1000),
        },
      });

      const res = await request(app)
        .get('/admin/overview')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.generatedAt).toBe(overviewTime.toISOString());

      const docSection = res.body.sections.find((s: any) => s.key === 'doctor-verification');
      expect(docSection).toBeDefined();
      expect(docSection).toEqual({
        key: 'doctor-verification',
        label: 'Doctors awaiting verification',
        status: 'ok',
        count: 2,
        oldestAgeSeconds: 7200, // 2 hours in seconds
        drillDownPath: '/doctors?verificationStatus=pending',
      });

      // PHI leakage assertion
      const responseString = JSON.stringify(res.body);
      expect(responseString).not.toContain(secretDoctorName);
      expect(responseString).not.toContain(secretDoctorEmail);
      expect(responseString).not.toContain(u1.id);
    });

    it('counts stale pending referrals and open disputes by age and leaks no identifiers', async () => {
      const overviewTime = new Date(FIXED_NOW.getTime() + 300_000);
      vi.setSystemTime(overviewTime);

      async function createReferral(status: 'pending' | 'accepted', updatedAt: Date) {
        const slot = await prisma.availabilitySlot.create({
          data: availabilitySlotFactory(testDoctorProfileId, {
            startTime: new Date(updatedAt.getTime() + 60_000),
            endTime: new Date(updatedAt.getTime() + 30 * 60_000),
            status: 'booked',
          }),
        });
        const appointment = await prisma.appointment.create({
          data: appointmentFactory(testPatientProfileId, testDoctorProfileId, slot.id, { status: 'completed' }),
        });
        const consultation = await prisma.consultation.create({ data: { appointmentId: appointment.id } });
        const referral = await prisma.referral.create({
          data: referralFactory(testPatientProfileId, consultation.id, testDoctorProfileId, testDoctorProfileId, {
            status,
            createdAt: updatedAt,
            updatedAt,
          }),
        });
        return referral.id;
      }

      // Threshold is REFERRAL_PENDING_STALE_DAYS (default 5 days); age uses updatedAt.
      const staleOldId = await createReferral('pending', new Date(overviewTime.getTime() - 8 * 86_400_000));
      const staleNewerId = await createReferral('pending', new Date(overviewTime.getTime() - 6 * 86_400_000));
      await createReferral('pending', new Date(overviewTime.getTime() - 4 * 86_400_000));
      await createReferral('accepted', new Date(overviewTime.getTime() - 10 * 86_400_000));

      async function createDispute(status: 'pending' | 'resolved', createdAt: Date) {
        const order = await prisma.order.create({
          data: { orderType: 'pharmacy', patientProfileId: testPatientProfileId },
        });
        const dispute = await prisma.orderDispute.create({
          data: {
            orderId: order.id,
            patientProfileId: testPatientProfileId,
            reason: `fixture dispute ${order.id}`,
            status,
            createdAt,
            updatedAt: createdAt,
          },
        });
        return { disputeId: dispute.id, orderId: order.id };
      }

      const pendingOld = await createDispute('pending', new Date(overviewTime.getTime() - 36 * 3_600_000));
      await createDispute('pending', new Date(overviewTime.getTime() - 10 * 3_600_000));
      await createDispute('resolved', new Date(overviewTime.getTime() - 72 * 3_600_000));

      const res = await request(app)
        .get('/admin/overview')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.generatedAt).toBe(overviewTime.toISOString());

      const referralSection = res.body.sections.find((s: any) => s.key === 'referrals-pending-too-long');
      expect(referralSection).toEqual({
        key: 'referrals-pending-too-long',
        label: 'Referrals pending too long',
        status: 'ok',
        count: 2,
        oldestAgeSeconds: 8 * 86_400,
        drillDownPath: '/admin/referrals?status=pending',
      });

      const disputeSection = res.body.sections.find((s: any) => s.key === 'open-order-disputes');
      expect(disputeSection).toEqual({
        key: 'open-order-disputes',
        label: 'Open order disputes',
        status: 'ok',
        count: 2,
        oldestAgeSeconds: 36 * 3_600,
        drillDownPath: '/admin/disputes',
      });

      const responseString = JSON.stringify(res.body);
      for (const value of [
        staleOldId,
        staleNewerId,
        pendingOld.disputeId,
        pendingOld.orderId,
        testPatientProfileId,
      ]) {
        expect(responseString).not.toContain(value);
      }
      expect(responseString).not.toContain('fixture dispute');
    });

    it('reports stuck funding and expired awaiting_signature payment intents without leaking amounts or ids (issue #504)', async () => {
      const overviewTime = new Date(FIXED_NOW.getTime() + 420_000);
      vi.setSystemTime(overviewTime);
      resetAdminOverviewCache();

      const facilityUser = await prisma.user.create({
        data: userFactory({ role: 'facility' }),
      });
      const facility = await prisma.facilityProfile.create({
        data: { userId: facilityUser.id, name: 'Overview Lab', type: 'lab' },
      });

      async function createIntentForTest(
        index: number,
        data: {
          status: 'created' | 'funding' | 'awaiting_signature' | 'escrowed';
          amount: bigint;
          fundingStartedAt?: Date;
          preparedExpiresAt?: Date;
          preparedTxHash?: string;
        },
      ) {
        const slot = await prisma.availabilitySlot.create({
          data: availabilitySlotFactory(testDoctorProfileId, {
            startTime: new Date(overviewTime.getTime() + (index + 1) * 3_600_000),
            endTime: new Date(overviewTime.getTime() + (index + 1) * 3_600_000 + 1_800_000),
            status: 'booked',
          }),
        });
        const appointment = await prisma.appointment.create({
          data: appointmentFactory(testPatientProfileId, testDoctorProfileId, slot.id, { status: 'completed' }),
        });
        const consultation = await prisma.consultation.create({
          data: { appointmentId: appointment.id },
        });
        const labOrder = await prisma.labOrder.create({
          data: {
            consultationId: consultation.id,
            patientProfileId: testPatientProfileId,
            orderingDoctorId: testDoctorProfileId,
            facilityProfileId: facility.id,
            amountStroops: data.amount,
            testType: `Panel ${index}`,
          },
        });
        return prisma.paymentIntent.create({
          data: {
            labOrderId: labOrder.id,
            patientProfileId: testPatientProfileId,
            facilityId: facility.id,
            amount: data.amount,
            assetCode: 'XLM',
            status: data.status,
            fundingStartedAt: data.fundingStartedAt ?? null,
            preparedExpiresAt: data.preparedExpiresAt ?? null,
            preparedTxHash: data.preparedTxHash ?? null,
          },
        });
      }

      // 2 stuck funding intents (past default 900s ESCROW_FUNDING_STALE_AFTER_SECONDS)
      await createIntentForTest(1, {
        status: 'funding',
        amount: 987654321n,
        fundingStartedAt: new Date(overviewTime.getTime() - 7200 * 1000), // 2h ago (oldest)
      });
      await createIntentForTest(2, {
        status: 'funding',
        amount: 123456789n,
        fundingStartedAt: new Date(overviewTime.getTime() - 1800 * 1000), // 30m ago
      });
      // 1 fresh funding intent (60s ago < 900s) — must NOT be counted
      await createIntentForTest(3, {
        status: 'funding',
        amount: 555555n,
        fundingStartedAt: new Date(overviewTime.getTime() - 60 * 1000),
      });

      // 2 expired awaiting_signature intents (preparedExpiresAt <= overviewTime)
      await createIntentForTest(4, {
        status: 'awaiting_signature',
        amount: 24681357n,
        preparedExpiresAt: new Date(overviewTime.getTime() - 900 * 1000), // expired 15m ago (oldest)
        preparedTxHash: 'a'.repeat(64),
      });
      await createIntentForTest(5, {
        status: 'awaiting_signature',
        amount: 13572468n,
        preparedExpiresAt: new Date(overviewTime.getTime() - 120 * 1000), // expired 2m ago
        preparedTxHash: 'b'.repeat(64),
      });
      // 1 unexpired awaiting_signature intent — must NOT be counted
      await createIntentForTest(6, {
        status: 'awaiting_signature',
        amount: 444444n,
        preparedExpiresAt: new Date(overviewTime.getTime() + 300 * 1000),
        preparedTxHash: 'c'.repeat(64),
      });
      // Non-intermediate states — must NOT be counted
      await createIntentForTest(7, { status: 'created', amount: 333333n });
      await createIntentForTest(8, { status: 'escrowed', amount: 222222n });

      const res = await request(app)
        .get('/admin/overview')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.generatedAt).toBe(overviewTime.toISOString());

      const stuckFunding = res.body.sections.find((s: any) => s.key === 'payments-stuck-funding');
      expect(stuckFunding).toEqual({
        key: 'payments-stuck-funding',
        label: 'Payment intents stuck in funding',
        status: 'ok',
        count: 2,
        oldestAgeSeconds: 7200,
        drillDownPath: '/payments/intents?status=funding',
      });

      const expiredPrepared = res.body.sections.find((s: any) => s.key === 'payments-stuck-awaiting-signature');
      expect(expiredPrepared).toEqual({
        key: 'payments-stuck-awaiting-signature',
        label: 'Payment intents past signature window',
        status: 'ok',
        count: 2,
        oldestAgeSeconds: 900,
        drillDownPath: '/payments/intents?status=awaiting_signature',
      });

      // No amounts, patient ids, facility ids or tx hashes in the overview response
      const bodyText = JSON.stringify(res.body);
      expect(bodyText).not.toContain('987654321');
      expect(bodyText).not.toContain('24681357');
      expect(bodyText).not.toContain(testPatientProfileId);
      expect(bodyText).not.toContain(facility.id);
      expect(bodyText).not.toContain('a'.repeat(64));

      // Drill-down paths resolve against the admin payment intents endpoint
      const fundingDrillDown = await request(app)
        .get(stuckFunding.drillDownPath)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(fundingDrillDown.status).toBe(200);
      expect(fundingDrillDown.body.items.length).toBeGreaterThanOrEqual(2);

      const awaitingDrillDown = await request(app)
        .get(expiredPrepared.drillDownPath)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(awaitingDrillDown.status).toBe(200);
      expect(awaitingDrillDown.body.items.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('GET /admin/metrics aggregation and suppression', () => {
    it('suppresses aggregate metrics when fewer than five eligible appointments qualify (< 5)', async () => {
      // Window A: 2026-08-01T00:00:00.000Z to 2026-08-15T00:00:00.000Z
      const fromStr = '2026-08-01T00:00:00.000Z';
      const toStr = '2026-08-15T00:00:00.000Z';

      // Seed 3 eligible appointments in Window A: 2 completed, 1 no_show (total 3 < 5)
      for (let i = 1; i <= 3; i++) {
        const slot = await prisma.availabilitySlot.create({
          data: availabilitySlotFactory(testDoctorProfileId, {
            startTime: new Date(`2026-08-0${i + 2}T10:00:00.000Z`),
            endTime: new Date(`2026-08-0${i + 2}T10:30:00.000Z`),
            status: 'booked',
          }),
        });
        await prisma.appointment.create({
          data: {
            ...appointmentFactory(testPatientProfileId, testDoctorProfileId, slot.id, {
              status: i === 3 ? 'no_show' : 'completed',
            }),
            createdAt: new Date('2026-08-01T08:00:00.000Z'),
          },
        });
      }

      // Also seed an in-window scheduled appointment (not eligible, must not count toward threshold)
      const scheduledSlot = await prisma.availabilitySlot.create({
        data: availabilitySlotFactory(testDoctorProfileId, {
          startTime: new Date('2026-08-06T10:00:00.000Z'),
          endTime: new Date('2026-08-06T10:30:00.000Z'),
          status: 'booked',
        }),
      });
      await prisma.appointment.create({
        data: {
          ...appointmentFactory(testPatientProfileId, testDoctorProfileId, scheduledSlot.id, {
            status: 'scheduled',
          }),
          createdAt: new Date('2026-08-01T08:00:00.000Z'),
        },
      });

      const res = await request(app)
        .get(`/admin/metrics?from=${fromStr}&to=${toStr}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.window).toEqual({
        from: fromStr,
        to: toStr,
        timeZone: 'UTC',
      });
      expect(res.body.minimumCellCount).toBe(5);

      // Verify suppression per docs/success-metrics.md
      expect(res.body.metrics.noShowRate).toEqual({
        status: 'suppressed',
        value: null,
        numerator: null,
        denominator: null,
      });
      expect(res.body.metrics.bookingLeadTimeDays).toEqual({
        status: 'suppressed',
        value: null,
        unit: 'days',
        denominator: null,
      });

      expect(res.body.metrics.timeFromSymptomToOrder).toEqual({ status: 'not_yet_available', value: null });
      expect(res.body.metrics.referralCompletionRate).toEqual({ status: 'not_yet_available', value: null });
      expect(res.body.metrics.ordersFulfilledWithinNDays).toEqual({ status: 'not_yet_available', value: null });
    });

    it('computes exact aggregate metrics for eligible appointments (>= 5) and leaks no PHI', async () => {
      // Window B: 2026-09-01T00:00:00.000Z to 2026-09-15T00:00:00.000Z
      const fromStr = '2026-09-01T00:00:00.000Z';
      const toStr = '2026-09-15T00:00:00.000Z';

      // Hand-derived seed specification:
      // 6 eligible appointments inside [from, to):
      // - 4 completed, 2 no_show.
      // - No-show rate = 2 / 6 = 1/3 (0.3333333333333333).
      // Lead times (appointmentAt - bookedAt):
      // 1: slot 2026-09-03T10:00Z, booked 2026-09-01T10:00Z -> 2 days (172,800s), completed
      // 2: slot 2026-09-04T10:00Z, booked 2026-09-02T10:00Z -> 2 days (172,800s), completed
      // 3: slot 2026-09-05T10:00Z, booked 2026-09-01T10:00Z -> 4 days (345,600s), completed
      // 4: slot 2026-09-06T10:00Z, booked 2026-09-02T10:00Z -> 4 days (345,600s), completed
      // 5: slot 2026-09-07T10:00Z, booked 2026-09-04T10:00Z -> 3 days (259,200s), no_show
      // 6: slot 2026-09-08T10:00Z, booked 2026-09-05T10:00Z -> 3 days (259,200s), no_show
      // Sum of lead times = 2 + 2 + 4 + 4 + 3 + 3 = 18 days.
      // Mean lead time = 18 / 6 = 3.0 days.
      const appointmentsData = [
        { slotStart: '2026-09-03T10:00:00.000Z', bookedAt: '2026-09-01T10:00:00.000Z', status: 'completed' as const },
        { slotStart: '2026-09-04T10:00:00.000Z', bookedAt: '2026-09-02T10:00:00.000Z', status: 'completed' as const },
        { slotStart: '2026-09-05T10:00:00.000Z', bookedAt: '2026-09-01T10:00:00.000Z', status: 'completed' as const },
        { slotStart: '2026-09-06T10:00:00.000Z', bookedAt: '2026-09-02T10:00:00.000Z', status: 'completed' as const },
        { slotStart: '2026-09-07T10:00:00.000Z', bookedAt: '2026-09-04T10:00:00.000Z', status: 'no_show' as const },
        { slotStart: '2026-09-08T10:00:00.000Z', bookedAt: '2026-09-05T10:00:00.000Z', status: 'no_show' as const },
      ];

      for (const item of appointmentsData) {
        const slot = await prisma.availabilitySlot.create({
          data: availabilitySlotFactory(testDoctorProfileId, {
            startTime: new Date(item.slotStart),
            endTime: new Date(new Date(item.slotStart).getTime() + 30 * 60_000),
            status: 'booked',
          }),
        });
        await prisma.appointment.create({
          data: {
            ...appointmentFactory(testPatientProfileId, testDoctorProfileId, slot.id, {
              status: item.status,
            }),
            createdAt: new Date(item.bookedAt),
          },
        });
      }

      // Out-of-window and non-eligible appointments that MUST NOT affect window metrics:
      // A) Before window: slot on 2026-08-31T23:59:59.000Z (< from)
      const beforeSlot = await prisma.availabilitySlot.create({
        data: availabilitySlotFactory(testDoctorProfileId, {
          startTime: new Date('2026-08-31T23:59:59.000Z'),
          endTime: new Date('2026-09-01T00:29:59.000Z'),
          status: 'booked',
        }),
      });
      await prisma.appointment.create({
        data: {
          ...appointmentFactory(testPatientProfileId, testDoctorProfileId, beforeSlot.id, {
            status: 'completed',
          }),
          createdAt: new Date('2026-08-25T10:00:00.000Z'),
        },
      });

      // B) At upper window boundary: slot exactly on 2026-09-15T00:00:00.000Z (half-open: excluded)
      const boundarySlot = await prisma.availabilitySlot.create({
        data: availabilitySlotFactory(testDoctorProfileId, {
          startTime: new Date('2026-09-15T00:00:00.000Z'),
          endTime: new Date('2026-09-15T00:30:00.000Z'),
          status: 'booked',
        }),
      });
      await prisma.appointment.create({
        data: {
          ...appointmentFactory(testPatientProfileId, testDoctorProfileId, boundarySlot.id, {
            status: 'completed',
          }),
          createdAt: new Date('2026-09-10T10:00:00.000Z'),
        },
      });

      // C) Inside window but scheduled: slot on 2026-09-09T10:00:00.000Z (must not count)
      const scheduledSlot = await prisma.availabilitySlot.create({
        data: availabilitySlotFactory(testDoctorProfileId, {
          startTime: new Date('2026-09-09T10:00:00.000Z'),
          endTime: new Date('2026-09-09T10:30:00.000Z'),
          status: 'booked',
        }),
      });
      await prisma.appointment.create({
        data: {
          ...appointmentFactory(testPatientProfileId, testDoctorProfileId, scheduledSlot.id, {
            status: 'scheduled',
          }),
          createdAt: new Date('2026-09-01T10:00:00.000Z'),
        },
      });

      const res = await request(app)
        .get(`/admin/metrics?from=${fromStr}&to=${toStr}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.window).toEqual({
        from: fromStr,
        to: toStr,
        timeZone: 'UTC',
      });
      expect(res.body.minimumCellCount).toBe(5);

      // Assert exact hand-derived numbers
      expect(res.body.metrics.noShowRate).toEqual({
        status: 'available',
        value: 2 / 6,
        numerator: 2,
        denominator: 6,
      });

      expect(res.body.metrics.bookingLeadTimeDays).toEqual({
        status: 'available',
        value: 3.0,
        unit: 'days',
        denominator: 6,
      });

      // Assert no PHI leaked in aggregate response
      const responseText = JSON.stringify(res.body);
      expect(responseText).not.toContain(testPatientProfileId);
      expect(responseText).not.toContain(testDoctorProfileId);
      expect(responseText).not.toContain('appointment');
      expect(responseText).not.toContain('patient');
    });
  });

  describe('GET /admin/overview outbox backlog (Phase 8, issue #505)', () => {
    it('counts dead letters and stale pending events with the oldest age, and never leaks payloads or lastError', async () => {
      const { resetAdminOverviewCache } = await import('../../src/admin-overview-sections.js');
      const now = new Date(FIXED_NOW.getTime() + 300_000);
      vi.setSystemTime(now);
      resetAdminOverviewCache();

      const secretPayload = 'SENSITIVE-OUTBOX-PAYLOAD';
      const secretError = 'SENSITIVE-LAST-ERROR-TEXT';
      await prisma.outboxEvent.createMany({
        data: [
          {
            type: 'order.fulfilled',
            payload: { note: secretPayload },
            status: 'dead',
            attempts: 5,
            lastError: secretError,
            createdAt: new Date(now.getTime() - 7200 * 1000),
            deadLetteredAt: new Date(now.getTime() - 7000 * 1000),
          },
          {
            type: 'appointment.booked',
            payload: { note: secretPayload },
            status: 'pending',
            createdAt: new Date(now.getTime() - 900 * 1000),
            availableAt: new Date(now.getTime() - 900 * 1000),
          },
          {
            type: 'appointment.booked',
            payload: { note: 'fresh' },
            status: 'pending',
            createdAt: new Date(now.getTime() - 60 * 1000),
            availableAt: new Date(now.getTime() - 60 * 1000),
          },
          {
            type: 'appointment.booked',
            payload: { note: 'processed' },
            status: 'processed',
            attempts: 1,
            createdAt: new Date(now.getTime() - 9000 * 1000),
            processedAt: new Date(now.getTime() - 8000 * 1000),
            lastError: secretError,
          },
        ],
      });

      const res = await request(app)
        .get('/admin/overview')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.body.generatedAt).toBe(now.toISOString());

      const outbox = res.body.sections.find((section: any) => section.key === 'outbox-backlog');
      expect(outbox).toEqual({
        key: 'outbox-backlog',
        label: 'Outbox backlog and dead letters',
        status: 'ok',
        count: 2,
        oldestAgeSeconds: 7200,
        drillDownPath: '/admin/outbox/dead-letters',
      });

      const text = JSON.stringify(res.body);
      expect(text).not.toContain(secretPayload);
      expect(text).not.toContain(secretError);
      expect(text).not.toContain('appointment.booked');
    });
  });

  describe('GET /admin/metrics buckets (Phase 8, issue #513)', () => {
    async function seedEligible(day: string, status: 'completed' | 'no_show') {
      const slotStart = new Date(`2026-06-${day}T10:00:00.000Z`);
      const slot = await prisma.availabilitySlot.create({
        data: availabilitySlotFactory(testDoctorProfileId, {
          startTime: slotStart,
          endTime: new Date(slotStart.getTime() + 30 * 60_000),
          status: 'booked',
        }),
      });
      await prisma.appointment.create({
        data: {
          ...appointmentFactory(testPatientProfileId, testDoctorProfileId, slot.id, { status }),
          createdAt: new Date(slotStart.getTime() - 24 * 60 * 60 * 1000),
        },
      });
    }

    it('returns weekly buckets with partial edges and independent suppression', async () => {
      // Week 2026-06-01 (Monday): 5 eligible (1 no_show) -> available.
      await seedEligible('02', 'completed');
      await seedEligible('03', 'completed');
      await seedEligible('04', 'completed');
      await seedEligible('05', 'completed');
      await seedEligible('06', 'no_show');
      // Week 2026-06-08: 2 eligible -> suppressed independently.
      await seedEligible('09', 'completed');
      await seedEligible('10', 'no_show');

      const from = '2026-06-02T00:00:00.000Z';
      const to = '2026-06-20T00:00:00.000Z';
      const res = await request(app)
        .get(`/admin/metrics?from=${from}&to=${to}&bucket=week`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.window).toEqual({ from, to, timeZone: 'UTC' });
      expect(res.body.metrics.noShowRate).toEqual({ status: 'available', value: 2 / 7, numerator: 2, denominator: 7 });
      expect(res.body.bucketing).toEqual({ unit: 'week', timeZone: 'UTC', weekStartsOn: 'monday' });
      expect(res.body.buckets).toHaveLength(3);
      expect(res.body.buckets.map(({ start, end, partial }: any) => ({ start, end, partial }))).toEqual([
        { start: '2026-06-01T00:00:00.000Z', end: '2026-06-08T00:00:00.000Z', partial: true },
        { start: '2026-06-08T00:00:00.000Z', end: '2026-06-15T00:00:00.000Z', partial: false },
        { start: '2026-06-15T00:00:00.000Z', end: '2026-06-22T00:00:00.000Z', partial: true },
      ]);

      expect(res.body.buckets[0].metrics.noShowRate).toEqual({ status: 'available', value: 0.2, numerator: 1, denominator: 5 });
      expect(res.body.buckets[0].metrics.bookingLeadTimeDays).toMatchObject({ status: 'available', value: 1, denominator: 5 });
      expect(res.body.buckets[1].metrics.noShowRate).toEqual({ status: 'suppressed', value: null, numerator: null, denominator: null });
      expect(res.body.buckets[1].metrics.bookingLeadTimeDays).toMatchObject({ status: 'suppressed', value: null, denominator: null });
      expect(res.body.buckets[2].metrics.noShowRate).toEqual({ status: 'suppressed', value: null, numerator: null, denominator: null });
    });

    it('returns UTC calendar month buckets across partial edges', async () => {
      const from = '2026-05-15T00:00:00.000Z';
      const to = '2026-07-10T00:00:00.000Z';
      const res = await request(app)
        .get(`/admin/metrics?from=${from}&to=${to}&bucket=month`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.bucketing).toEqual({ unit: 'month', timeZone: 'UTC' });
      expect(res.body.buckets).toHaveLength(3);
      expect(res.body.buckets.map(({ start, end, partial }: any) => ({ start, end, partial }))).toEqual([
        { start: '2026-05-01T00:00:00.000Z', end: '2026-06-01T00:00:00.000Z', partial: true },
        { start: '2026-06-01T00:00:00.000Z', end: '2026-07-01T00:00:00.000Z', partial: false },
        { start: '2026-07-01T00:00:00.000Z', end: '2026-08-01T00:00:00.000Z', partial: true },
      ]);
      expect(res.body.buckets[0].metrics.noShowRate.status).toBe('suppressed');
      expect(res.body.buckets[1].metrics.noShowRate).toEqual({ status: 'available', value: 2 / 7, numerator: 2, denominator: 7 });
      expect(res.body.buckets[2].metrics.noShowRate.status).toBe('suppressed');
    });
  });
});
