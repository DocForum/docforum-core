// Per-request Prisma query budgets (issue #122).
//
// The budget assertion has to hold at 1 row AND at 50 rows: a number that
// grows with the fixture is an N+1, and that is exactly the bug class that
// passes functional tests and then misses the ~300 ms list target in
// production. This suite seeds both sizes for the list endpoints that grow
// with a patient's or doctor's history, measures each request through
// `tests/helpers/query-budget.ts`, and asserts a constant budget.
//
// Self-contained like the other integration suites: its own throwaway
// Postgres on port 5492, UTF-8 encoded (the migration that inserts an arrow
// character fails under a WIN1252 cluster), migrations applied via the
// local Prisma CLI rather than `npx` so it runs on Windows too.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import EmbeddedPostgres from 'embedded-postgres';
import { expectQueryBudget, measureQueries } from '../helpers/query-budget.js';

const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 5492;
const runId = Date.now();

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docforum-query-budgets-pg-'));
const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'docforum',
  password: 'docforum',
  port: PORT,
  persistent: false,
  initdbFlags: ['--encoding=UTF8'],
});

const databaseUrl = `postgresql://docforum:docforum@localhost:${PORT}/docforum_query_budgets_test`;

type App = ReturnType<typeof import('../../src/app.js').createApp>;
type Prisma = typeof import('../../src/db/prisma-client.js').prisma;
type Role = 'patient' | 'doctor' | 'facility' | 'admin';

describe('query budgets for list endpoints', () => {
  let app: App;
  let prisma: Prisma;
  let signAccessToken: (payload: { sub: string; role: Role }) => string;

  let smallPatientToken: string;
  let manyPatientToken: string;
  let smallPatientUserId: string;
  let manyPatientUserId: string;
  let smallDoctorToken: string;
  let manyDoctorToken: string;
  let smallFacilityToken: string;
  let manyFacilityToken: string;
  let adminToken: string;
  let smallDoctorId: string;
  let manyDoctorId: string;

  async function createUser(role: Role, label: string) {
    const user = await prisma.user.create({
      data: {
        email: `${role}-${label}-${runId}@example.com`,
        passwordHash: 'unused-in-test',
        role,
        emailVerifiedAt: new Date(),
      },
    });
    return { user, token: signAccessToken({ sub: user.id, role }) };
  }

  async function createPatient(label: string) {
    const { user, token } = await createUser('patient', label);
    const profile = await prisma.patientProfile.create({
      data: { userId: user.id, fullName: `Patient ${label}` },
    });
    return { user, token, profile };
  }

  async function createDoctor(label: string) {
    const { user, token } = await createUser('doctor', label);
    const profile = await prisma.doctorProfile.create({
      data: {
        userId: user.id,
        fullName: `Doctor ${label}`,
        timeZone: 'UTC',
        verificationStatus: 'verified',
      },
    });
    return { user, token, profile };
  }

  /** `count` booked appointments (and, when `withConsultation`, a consultation
   * each) for one patient/doctor pair, starting on a fixed future day so the
   * doctor schedule range is stable. Returns the consultation ids. */
  async function seedVisits(
    patientProfileId: string,
    doctorProfileId: string,
    count: number,
    withConsultation: boolean,
  ): Promise<string[]> {
    const base = new Date('2031-05-06T09:00:00Z').getTime();
    const consultationIds: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const startTime = new Date(base + index * 30 * 60_000);
      const slot = await prisma.availabilitySlot.create({
        data: {
          doctorProfileId,
          status: 'booked',
          startTime,
          endTime: new Date(startTime.getTime() + 25 * 60_000),
        },
      });
      const appointment = await prisma.appointment.create({
        data: { patientProfileId, doctorProfileId, availabilitySlotId: slot.id, status: 'scheduled' },
      });
      if (withConsultation) {
        const consultation = await prisma.consultation.create({
          data: { appointmentId: appointment.id, outcome: 'resolved', signedAt: new Date() },
        });
        consultationIds.push(consultation.id);
      }
    }
    return consultationIds;
  }

  beforeAll(async () => {
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('docforum_query_budgets_test');
    execFileSync(
      process.execPath,
      [path.join(BACKEND_ROOT, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'],
      {
        cwd: BACKEND_ROOT,
        env: { ...process.env, DATABASE_URL: databaseUrl },
        stdio: 'pipe',
      },
    );

    process.env.DATABASE_URL = databaseUrl;
    const appModule = await import('../../src/app.js');
    const dbModule = await import('../../src/db/prisma-client.js');
    const tokensModule = await import('../../src/modules/auth/services/tokens.js');
    app = appModule.createApp();
    prisma = dbModule.prisma;
    signAccessToken = tokensModule.signAccessToken;

    const smallPatient = await createPatient('small');
    const manyPatient = await createPatient('many');
    const smallDoctor = await createDoctor('small');
    const manyDoctor = await createDoctor('many');
    smallPatientToken = smallPatient.token;
    manyPatientToken = manyPatient.token;
    smallPatientUserId = smallPatient.user.id;
    manyPatientUserId = manyPatient.user.id;
    smallDoctorToken = smallDoctor.token;
    manyDoctorToken = manyDoctor.token;
    smallDoctorId = smallDoctor.profile.id;
    manyDoctorId = manyDoctor.profile.id;

    // One intake per patient so the intake list endpoint has data at both sizes.
    await prisma.intakeForm.createMany({
      data: Array.from({ length: 1 }, () => ({
        patientProfileId: smallPatient.profile.id,
        symptoms: 'test symptoms',
        freeTextNotes: 'test notes',
      })),
    });
    await prisma.intakeForm.createMany({
      data: Array.from({ length: 50 }, (_, index) => ({
        patientProfileId: manyPatient.profile.id,
        symptoms: `many intake ${index}`,
        freeTextNotes: `many intake notes ${index}`,
      })),
    });

    async function createFacility(label: string, name: string) {
      const account = await createUser('facility', label);
      const profile = await prisma.facilityProfile.create({
        data: { userId: account.user.id, name, type: 'pharmacy' },
      });
      await prisma.facilityCapability.create({
        data: { facilityProfileId: profile.id, capabilityType: 'medication_dispense' },
      });
      return { profile, token: account.token };
    }
    const smallFacility = await createFacility('facility-small', 'Small Query Budget Pharmacy');
    const manyFacility = await createFacility('facility-many', 'Many Query Budget Pharmacy');
    smallFacilityToken = smallFacility.token;
    manyFacilityToken = manyFacility.token;

    const smallConsultations = await seedVisits(smallPatient.profile.id, smallDoctor.profile.id, 1, true);
    const manyConsultations = await seedVisits(manyPatient.profile.id, manyDoctor.profile.id, 50, true);

    // One referral per consultation, all pointed at the same target doctor, so
    // the patient's and the target doctor's referral lists are the 1/50 pair.
    for (const [index, consultationId] of manyConsultations.entries()) {
      await prisma.referral.create({
        data: {
          patientProfileId: manyPatient.profile.id,
          sourceConsultationId: consultationId,
          referringDoctorId: smallDoctor.profile.id,
          targetDoctorId: manyDoctor.profile.id,
          snapshotNotes: `many referral ${index}`,
        },
      });
    }
    const smallCalendarToken = 'a'.repeat(64);
    const manyCalendarToken = 'b'.repeat(64);
    await prisma.doctorCalendarFeed.createMany({
      data: [
        {
          doctorProfileId: smallDoctor.profile.id,
          tokenHash: createHash('sha256').update(smallCalendarToken).digest('hex'),
        },
        {
          doctorProfileId: manyDoctor.profile.id,
          tokenHash: createHash('sha256').update(manyCalendarToken).digest('hex'),
        },
      ],
    });
    await prisma.referral.create({
      data: {
        patientProfileId: smallPatient.profile.id,
        sourceConsultationId: smallConsultations[0]!,
        referringDoctorId: manyDoctor.profile.id,
        targetDoctorId: smallDoctor.profile.id,
        snapshotNotes: 'small referral',
      },
    });

    // Prescriptions (with one fulfillment record each) so both the patient's
    // order list and the facility's queue are measured at both sizes.
    for (const consultationId of manyConsultations) {
      const prescription = await prisma.prescription.create({
        data: {
          consultationId,
          patientProfileId: manyPatient.profile.id,
          prescribingDoctorId: manyDoctor.profile.id,
          facilityProfileId: manyFacility.profile.id,
          amountStroops: 1_000n,
        },
      });
      await prisma.fulfillmentRecord.create({
        data: { prescriptionId: prescription.id, facilityId: manyFacility.profile.id },
      });
    }
    const smallPrescription = await prisma.prescription.create({
      data: {
        consultationId: smallConsultations[0]!,
        patientProfileId: smallPatient.profile.id,
        prescribingDoctorId: smallDoctor.profile.id,
        facilityProfileId: smallFacility.profile.id,
        amountStroops: 1_000n,
      },
    });
    await prisma.fulfillmentRecord.create({
      data: { prescriptionId: smallPrescription.id, facilityId: smallFacility.profile.id },
    });

    await prisma.notification.createMany({
      data: Array.from({ length: 50 }, (_, index) => ({
        userId: manyPatient.user.id,
        type: 'appointment_booked',
        payload: { appointmentId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}` },
      })),
    });
    await prisma.notification.create({
      data: { userId: smallPatient.user.id, type: 'appointment_booked', payload: { appointmentId: '00000000-0000-4000-8000-000000000099' } },
    });

    // Closure calendar (issue #131): one closure on its own day and fifty on
    // another, so both lists are measured at 1 row and at 50 rows.
    await prisma.closurePeriod.create({
      data: {
        scope: 'platform',
        startDate: new Date('2032-03-01T00:00:00.000Z'),
        endDate: new Date('2032-03-01T00:00:00.000Z'),
        reason: 'query budget small closure',
      },
    });
    await prisma.closurePeriod.createMany({
      data: Array.from({ length: 50 }, (_, index) => {
        // One closure per day from 2032-04-01, so 50 days fit April–May.
        const day = new Date(Date.UTC(2032, 3, 1 + index));
        return { scope: 'platform' as const, startDate: day, endDate: day, reason: `query budget closure ${index}` };
      }),
    });
    const adminUser = await createUser('admin', 'closure-admin');
    adminToken = adminUser.token;

    // Admin facility directory (issue #524): one facility tagged "solo" and
    // 50 tagged "bulk", each with a capability row, so the same `q` filter
    // can select the 1-row vs 50-row page.
    async function createPlainFacility(label: string, name: string) {
      const account = await createUser('facility', label);
      const profile = await prisma.facilityProfile.create({
        data: { userId: account.user.id, name, type: 'lab' },
      });
      await prisma.facilityCapability.create({
        data: { facilityProfileId: profile.id, capabilityType: 'lab_test' },
      });
      return profile;
    }
    await createPlainFacility(`admin-facility-solo-${runId}`, `Budget Solo Lab ${runId}`);
    for (let index = 0; index < 50; index += 1) {
      await createPlainFacility(`admin-facility-bulk-${runId}-${index}`, `Budget Bulk Lab ${runId} ${index}`);
    }

    // Public doctor search: 50 verified doctors with a specialty and one open
    // slot each, plus the two doctors above. Measured with `limit=1` and
    // `limit=50` (result size, not a different query shape).
    const specialty = await prisma.specialty.create({
      data: { name: `Query Budget Specialty ${runId}`, slug: `query-budget-${runId}` },
    });
    const directoryDoctorIds: string[] = [];
    for (let index = 0; index < 50; index += 1) {
      const doctor = await createDoctor(`directory-${index}`);
      directoryDoctorIds.push(doctor.profile.id);
      await prisma.doctorSpecialty.create({
        data: { doctorProfileId: doctor.profile.id, specialtyId: specialty.id },
      });
      await prisma.availabilitySlot.create({
        data: {
          doctorProfileId: doctor.profile.id,
          status: 'open',
          startTime: new Date(Date.now() + 24 * 60 * 60_000 + index * 60_000),
          endTime: new Date(Date.now() + 24 * 60 * 60_000 + index * 60_000 + 30 * 60_000),
        },
      });
    }

    // Issue #473/#474/#475: fixtures for the still-unmeasured list endpoints.
    // "Many" here means the side already carrying the 50-row fixtures above,
    // so this just adds those endpoints' own data on top of the same two
    // patient/doctor pairs rather than inventing new ones.

    // Waitlist entries (patient).
    await prisma.waitlistEntry.create({
      data: {
        patientProfileId: smallPatient.profile.id,
        doctorProfileId: smallDoctor.profile.id,
        earliestAcceptable: new Date('2031-06-01T00:00:00Z'),
        latestAcceptable: new Date('2031-06-10T00:00:00Z'),
        holdDurationMinutes: 30,
      },
    });
    // One doctor per entry (reusing the directory doctors seeded above): the
    // active-waitlist-entry unique index is per (patient, doctor, specialty),
    // so 50 entries against the same doctor would collide on it.
    await prisma.waitlistEntry.createMany({
      data: directoryDoctorIds.map((doctorProfileId, index) => ({
        patientProfileId: manyPatient.profile.id,
        doctorProfileId,
        earliestAcceptable: new Date(Date.UTC(2031, 6, 1 + index)),
        latestAcceptable: new Date(Date.UTC(2031, 6, 5 + index)),
        holdDurationMinutes: 30,
      })),
    });

    // Follow-up requests (patient), one per consultation already seeded above.
    await prisma.followUpRequest.create({
      data: {
        consultationId: smallConsultations[0]!,
        doctorProfileId: smallDoctor.profile.id,
        patientProfileId: smallPatient.profile.id,
        windowStart: new Date('2031-06-01T00:00:00Z'),
        windowEnd: new Date('2031-06-10T00:00:00Z'),
      },
    });
    await prisma.followUpRequest.createMany({
      data: manyConsultations.map((consultationId) => ({
        consultationId,
        doctorProfileId: manyDoctor.profile.id,
        patientProfileId: manyPatient.profile.id,
        windowStart: new Date('2031-06-01T00:00:00Z'),
        windowEnd: new Date('2031-06-10T00:00:00Z'),
      })),
    });

    // Payment intents (patient history + facility ledger): one per
    // prescription already seeded above (1 for the small side, 50 for the
    // many side), so both the patient's and the facility's lists share the
    // 1/50 pair without a second round of order fixtures.
    const smallPrescriptionForPayment = await prisma.prescription.findFirstOrThrow({
      where: { patientProfileId: smallPatient.profile.id },
    });
    await prisma.paymentIntent.create({
      data: {
        prescriptionId: smallPrescriptionForPayment.id,
        patientProfileId: smallPatient.profile.id,
        facilityId: smallFacility.profile.id,
        amount: 1_000n,
        assetCode: 'XLM',
        status: 'escrowed',
      },
    });
    const manyPrescriptionsForPayment = await prisma.prescription.findMany({
      where: { patientProfileId: manyPatient.profile.id },
    });
    await prisma.paymentIntent.createMany({
      data: manyPrescriptionsForPayment.map((prescription: { id: string }) => ({
        prescriptionId: prescription.id,
        patientProfileId: manyPatient.profile.id,
        facilityId: manyFacility.profile.id,
        amount: 1_000n,
        assetCode: 'XLM',
        status: 'escrowed' as const,
      })),
    });

    // Unacknowledged lab results (doctor's abnormal-result tasks): one lab
    // order + result + open acknowledgement per side.
    async function seedUnacknowledgedLabResult(
      patientProfileId: string,
      doctorProfileId: string,
      facilityProfileId: string,
      consultationId: string,
      label: string,
    ) {
      const labOrder = await prisma.labOrder.create({
        data: {
          consultationId,
          patientProfileId,
          orderingDoctorId: doctorProfileId,
          facilityProfileId,
          amountStroops: 500n,
          testType: `query budget lab test ${label}`,
        },
      });
      const labResult = await prisma.labResult.create({
        data: {
          labOrderId: labOrder.id,
          fulfillingFacilityId: facilityProfileId,
          abnormality: 'abnormal',
        },
      });
      await prisma.labResultAcknowledgement.create({
        data: {
          labResultId: labResult.id,
          orderingDoctorId: doctorProfileId,
          severity: 'abnormal',
          escalationDueAt: new Date(Date.now() + 24 * 60 * 60_000),
        },
      });
    }
    await seedUnacknowledgedLabResult(
      smallPatient.profile.id,
      smallDoctor.profile.id,
      smallFacility.profile.id,
      smallConsultations[0]!,
      'small',
    );
    for (const [index, consultationId] of manyConsultations.entries()) {
      await seedUnacknowledgedLabResult(
        manyPatient.profile.id,
        manyDoctor.profile.id,
        manyFacility.profile.id,
        consultationId,
        `many-${index}`,
      );
    }

    // Order disputes (admin queue): one order + dispute per side.
    async function seedDispute(patientProfileId: string, facilityProfileId: string, label: string) {
      const order = await prisma.order.create({
        data: { orderType: 'pharmacy', patientProfileId, facilityProfileId },
      });
      await prisma.orderDispute.create({
        data: { orderId: order.id, patientProfileId, reason: `query budget dispute ${label}` },
      });
    }
    await seedDispute(smallPatient.profile.id, smallFacility.profile.id, 'small');
    for (let index = 0; index < 50; index += 1) {
      await seedDispute(manyPatient.profile.id, manyFacility.profile.id, `many-${index}`);
    }

    // Audit events (admin trail): seeded directly rather than relying on
    // incidental side effects from the requests above, so the fixture holds
    // exactly 50 rows regardless of what else in this file happens to log.
    await prisma.auditEvent.createMany({
      data: Array.from({ length: 50 }, (_, index) => ({
        actorUserId: adminUser.user.id,
        actorRole: 'admin' as const,
        entityType: 'Order',
        entityId: `query-budget-audit-${runId}-${index}`,
        action: 'order.viewed',
      })),
    });
  }, 240_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await pg.stop();
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  /** Both fixture sizes for one endpoint, measured against the same budget. */
  async function expectConstantBudget(
    budget: number,
    small: (agent: ReturnType<typeof request>) => request.Test,
    many: (agent: ReturnType<typeof request>) => request.Test,
  ) {
    const one = await expectQueryBudget(app, small, budget);
    const fifty = await expectQueryBudget(app, many, budget);
    return { one, fifty };
  }

  it('keeps GET /appointments/mine constant from 1 to 50 appointments', async () => {
    const { one, fifty } = await expectConstantBudget(
      5,
      (a) => a.get('/appointments/mine').set('Authorization', `Bearer ${smallPatientToken}`),
      (a) => a.get('/appointments/mine').set('Authorization', `Bearer ${manyPatientToken}`),
    );
    // Guard the fixtures themselves: if both lists returned 0 rows the budget
    // would pass without exercising anything.
    expect(one.response.body).toHaveLength(1);
    expect(fifty.response.body).toHaveLength(50);
  });

  it('keeps GET /appointments/doctor constant from 1 to 50 appointments', async () => {
    const range = '?from=2031-05-05&to=2031-05-08';
    const { one, fifty } = await expectConstantBudget(
      6,
      (a) => a.get(`/appointments/doctor${range}`).set('Authorization', `Bearer ${smallDoctorToken}`),
      (a) => a.get(`/appointments/doctor${range}`).set('Authorization', `Bearer ${manyDoctorToken}`),
    );
    expect(one.response.body).toHaveLength(1);
    expect(fifty.response.body).toHaveLength(50);
  });

  it('keeps GET /calendar/:token.ics constant from 1 to 50 appointments', async () => {
    const { one, fifty } = await expectConstantBudget(
      4,
      (a) => a.get(`/calendar/${'a'.repeat(64)}.ics`),
      (a) => a.get(`/calendar/${'b'.repeat(64)}.ics`),
    );
    expect((one.response.text.match(/BEGIN:VEVENT/g) ?? []).length).toBe(1);
    expect((fifty.response.text.match(/BEGIN:VEVENT/g) ?? []).length).toBe(50);
  });

  it('keeps GET /consultations/mine constant as the page grows', async () => {
    const { one, fifty } = await expectConstantBudget(
      9,
      (a) => a.get('/consultations/mine').set('Authorization', `Bearer ${smallPatientToken}`),
      (a) => a.get('/consultations/mine').set('Authorization', `Bearer ${manyPatientToken}`),
    );
    expect(one.response.body.items).toHaveLength(1);
    // The page is capped at 20; the point is the query count, not page size.
    expect(fifty.response.body.items).toHaveLength(20);
  });

  it('keeps GET /consultations/doctor constant as the page grows', async () => {
    const { one, fifty } = await expectConstantBudget(
      10,
      (a) => a.get('/consultations/doctor').set('Authorization', `Bearer ${smallDoctorToken}`),
      (a) => a.get('/consultations/doctor').set('Authorization', `Bearer ${manyDoctorToken}`),
    );
    expect(one.response.body.items).toHaveLength(1);
    expect(fifty.response.body.items).toHaveLength(20);
  });

  // Regression test for the N+1 this issue found: the list used to write one
  // AccessLog row per referral (53 queries at 50 rows). Access logs are now one
  // batched INSERT, so the count stays flat.
  it('keeps GET /referrals/mine constant from 1 to 50 referrals', async () => {
    const { one, fifty } = await expectConstantBudget(
      5,
      (a) => a.get('/referrals/mine').set('Authorization', `Bearer ${smallPatientToken}`),
      (a) => a.get('/referrals/mine').set('Authorization', `Bearer ${manyPatientToken}`),
    );
    expect(one.response.body.referrals).toHaveLength(1);
    expect(fifty.response.body.referrals).toHaveLength(50);
  });

  it('keeps GET /intake/mine constant from 1 to 50 intakes', async () => {
    const { one, fifty } = await expectConstantBudget(
      4,
      (a) => a.get('/intake/mine').set('Authorization', `Bearer ${smallPatientToken}`),
      (a) => a.get('/intake/mine').set('Authorization', `Bearer ${manyPatientToken}`),
    );
    // Budget is constant at 4 regardless of intake count (batched access log write).
    expect(one.queries).toBe(4);
    expect(fifty.queries).toBe(4);
  });

  it('keeps GET /referrals/incoming constant as the page grows', async () => {
    const { one, fifty } = await expectConstantBudget(
      5,
      (a) => a.get('/referrals/incoming').set('Authorization', `Bearer ${smallDoctorToken}`),
      (a) => a.get('/referrals/incoming').set('Authorization', `Bearer ${manyDoctorToken}`),
    );
    expect(one.response.body.items).toHaveLength(1);
    expect(fifty.response.body.items).toHaveLength(20);
  });

  it('keeps GET /orders/mine constant from 1 to 50 prescriptions', async () => {
    const { one, fifty } = await expectConstantBudget(
      4,
      (a) => a.get('/orders/mine').set('Authorization', `Bearer ${smallPatientToken}`),
      (a) => a.get('/orders/mine').set('Authorization', `Bearer ${manyPatientToken}`),
    );
    expect(one.response.body.prescriptions).toHaveLength(1);
    expect(fifty.response.body.prescriptions).toHaveLength(50);
  });

  it('keeps GET /notifications constant from 1 to 50 notifications', async () => {
    const { one, fifty } = await expectConstantBudget(
      2,
      (a) => a.get('/notifications?limit=50').set('Authorization', `Bearer ${smallPatientToken}`),
      (a) => a.get('/notifications?limit=50').set('Authorization', `Bearer ${manyPatientToken}`),
    );
    expect(one.response.body.items).toHaveLength(1);
    expect(fifty.response.body.items).toHaveLength(50);
  });

  // Issue #548: the new `type` filter is applied DB-side, so it must not add
  // a per-row query any more than the unfiltered list above does.
  it('keeps GET /notifications?type=... constant from 1 to 50 matching notifications', async () => {
    await prisma.notification.createMany({
      data: Array.from({ length: 50 }, (_, index) => ({
        userId: manyPatientUserId,
        type: 'booking_confirmed',
        payload: { appointmentId: `00000000-0000-4000-8000-1${String(index).padStart(11, '0')}` },
      })),
    });
    await prisma.notification.create({
      data: {
        userId: smallPatientUserId,
        type: 'booking_confirmed',
        payload: { appointmentId: '00000000-0000-4000-8000-199999999999' },
      },
    });

    const { one, fifty } = await expectConstantBudget(
      2,
      (a) =>
        a
          .get('/notifications?limit=50&type=booking_confirmed')
          .set('Authorization', `Bearer ${smallPatientToken}`),
      (a) =>
        a
          .get('/notifications?limit=50&type=booking_confirmed')
          .set('Authorization', `Bearer ${manyPatientToken}`),
    );
    expect(one.response.body.items).toHaveLength(1);
    expect(fifty.response.body.items).toHaveLength(50);
    expect(
      fifty.response.body.items.every((item: { type: string }) => item.type === 'booking_confirmed'),
    ).toBe(true);
  });

  it('counts per request when two measured requests run concurrently', async () => {
    // The whole reason the counter is keyed by a request header rather than a
    // module-level number: parallel test files (and parallel requests) must not
    // see each other's queries. A shared counter would report 7 and 7 here.
    const [appointments, notifications] = await Promise.all([
      measureQueries(app, (a) =>
        a.get('/appointments/mine').set('Authorization', `Bearer ${manyPatientToken}`),
      ),
      measureQueries(app, (a) =>
        a.get('/notifications?limit=50').set('Authorization', `Bearer ${smallPatientToken}`),
      ),
    ]);
    expect(appointments.queries).toBe(5);
    expect(notifications.queries).toBe(2);
  });

  it('keeps GET /doctors constant from 1 to 50 results', async () => {
    const { one, fifty } = await expectConstantBudget(
      3,
      (a) => a.get('/doctors?limit=1'),
      (a) => a.get('/doctors?limit=50'),
    );
    expect(one.response.body.items).toHaveLength(1);
    expect(fifty.response.body.items).toHaveLength(50);
  });

  // Issue #131: both closure lists are single-query reads; a per-row query
  // would mean deriving something from each closure, which they never do.
  it('keeps the closure lists constant from 1 to 50 closures', async () => {
    const publicRange = (from: string, to: string) => `/availability/closures?from=${from}&to=${to}`;
    const { one, fifty } = await expectConstantBudget(
      1,
      (a) => a.get(publicRange('2032-03-01', '2032-03-31')),
      (a) => a.get(publicRange('2032-04-01', '2032-06-30')),
    );
    expect(one.response.body.closures).toHaveLength(1);
    expect(fifty.response.body.closures).toHaveLength(50);

    const adminRange = (from: string, to: string) => `/availability/admin/closures?from=${from}&to=${to}`;
    const admin = await expectConstantBudget(
      2,
      (a) => a.get(adminRange('2032-03-01', '2032-03-31')).set('Authorization', `Bearer ${adminToken}`),
      (a) => a.get(adminRange('2032-04-01', '2032-06-30')).set('Authorization', `Bearer ${adminToken}`),
    );
    expect(admin.one.response.body.closures).toHaveLength(1);
    expect(admin.fifty.response.body.closures).toHaveLength(50);
  });

  it('keeps GET /pharmacy-orders/facility/queue constant from 1 to 50 records', async () => {
    // Was 3 before issue #525 added the `labOrder: { select: { urgency } }`
    // include (urgent-first ordering) — one more relation fetched in the
    // same batched query pattern as the existing `facility` include, not a
    // per-row lookup.
    const { one, fifty } = await expectConstantBudget(
      4,
      (a) => a.get('/pharmacy-orders/facility/queue').set('Authorization', `Bearer ${smallFacilityToken}`),
      (a) => a.get('/pharmacy-orders/facility/queue').set('Authorization', `Bearer ${manyFacilityToken}`),
    );
    expect(one.response.body.records).toHaveLength(1);
    expect(fifty.response.body.records).toHaveLength(50);
  });

  it('keeps GET /admin/facilities constant from 1 to 50 results (issue #524)', async () => {
    // One query for the facility page, one batched query for its
    // `capabilities` relation, one batched call into the users service for
    // deactivation status — all independent of page size.
    const { one, fifty } = await expectConstantBudget(
      3,
      (a) => a.get('/admin/facilities').query({ q: `Budget Solo Lab ${runId}` }).set('Authorization', `Bearer ${adminToken}`),
      (a) => a.get('/admin/facilities').query({ q: `Budget Bulk Lab ${runId}`, limit: 50 }).set('Authorization', `Bearer ${adminToken}`),
    );
    expect(one.response.body.facilities).toHaveLength(1);
    expect(fifty.response.body.facilities).toHaveLength(50);
  });

  // Issue #473: the referring doctor's own created-referrals list. The
  // "many" referrals above were all created by smallDoctor (targeting
  // manyDoctor), and the one "small" referral was created by manyDoctor —
  // so the same fixture pair gives a 1-row and a 50-row list here too.
  it('keeps GET /referrals/created constant from 1 to 50 referrals', async () => {
    const { one, fifty } = await expectConstantBudget(
      3,
      (a) => a.get('/referrals/created').set('Authorization', `Bearer ${manyDoctorToken}`),
      (a) => a.get('/referrals/created').set('Authorization', `Bearer ${smallDoctorToken}`),
    );
    expect(one.response.body).toHaveLength(1);
    expect(fifty.response.body).toHaveLength(50);
  });

  it('keeps GET /appointments/waitlist/list constant from 1 to 50 entries', async () => {
    const { one, fifty } = await expectConstantBudget(
      3,
      (a) => a.get('/appointments/waitlist/list').set('Authorization', `Bearer ${smallPatientToken}`),
      (a) => a.get('/appointments/waitlist/list').set('Authorization', `Bearer ${manyPatientToken}`),
    );
    expect(one.response.body).toHaveLength(1);
    expect(fifty.response.body).toHaveLength(50);
  });

  it('keeps GET /follow-ups/mine constant from 1 to 50 follow-ups', async () => {
    const { one, fifty } = await expectConstantBudget(
      3,
      (a) => a.get('/follow-ups/mine').set('Authorization', `Bearer ${smallPatientToken}`),
      (a) => a.get('/follow-ups/mine').set('Authorization', `Bearer ${manyPatientToken}`),
    );
    expect(one.response.body).toHaveLength(1);
    expect(fifty.response.body).toHaveLength(50);
  });

  // Issue #474: patient payment history, facility ledger and the doctor's
  // unacknowledged-result queue. Payment rows are seeded directly through
  // Prisma (as the rest of this file does), so no escrow SDK call is ever
  // made by these read-only list endpoints.
  it('keeps GET /payments/mine constant from 1 to 50 payments', async () => {
    const { one, fifty } = await expectConstantBudget(
      // 1 (auth) + 1 (patient profile) + 3 (paymentIntent is a
      // protectedDelegate: each call opens its own transaction and issues
      // two `SET LOCAL`/`set_config` statements before the real query).
      5,
      (a) => a.get('/payments/mine').set('Authorization', `Bearer ${smallPatientToken}`),
      (a) => a.get('/payments/mine').set('Authorization', `Bearer ${manyPatientToken}`),
    );
    expect(one.response.body.items).toHaveLength(1);
    expect(fifty.response.body.items.length).toBeGreaterThanOrEqual(20);
  });

  it('keeps GET /payments/facility/ledger constant from 1 to 50 payments', async () => {
    const { one, fifty } = await expectConstantBudget(
      // 1 (auth) + 1 (facility profile) + two separate paymentIntent calls
      // in parallel (the page query and the aggregate), each a
      // protectedDelegate transaction costing 3 queries: 2 + 3 + 3.
      8,
      (a) => a.get('/payments/facility/ledger').set('Authorization', `Bearer ${smallFacilityToken}`),
      (a) => a.get('/payments/facility/ledger').set('Authorization', `Bearer ${manyFacilityToken}`),
    );
    expect(one.response.body.items).toHaveLength(1);
    expect(fifty.response.body.items.length).toBeGreaterThanOrEqual(20);
  });

  it('keeps GET /lab-results/unacknowledged constant from 1 to 50 results', async () => {
    const { one, fifty } = await expectConstantBudget(
      3,
      (a) => a.get('/lab-results/unacknowledged').set('Authorization', `Bearer ${smallDoctorToken}`),
      (a) => a.get('/lab-results/unacknowledged').set('Authorization', `Bearer ${manyDoctorToken}`),
    );
    expect(one.response.body.items).toHaveLength(1);
    expect(fifty.response.body.items).toHaveLength(50);
  });

  // Issue #475: the admin list endpoints. /admin/users and
  // /admin/audit-events already have far more than 50 rows from the fixtures
  // above, so they're measured by `limit` (result size) the same way
  // GET /doctors is above; the referral queue and dispute queue are measured
  // by the same small/many profile pair as the rest of the suite.
  it('keeps GET /admin/users constant from 1 to 50 results', async () => {
    const { one, fifty } = await expectConstantBudget(
      3,
      (a) => a.get('/admin/users?limit=1').set('Authorization', `Bearer ${adminToken}`),
      (a) => a.get('/admin/users?limit=50').set('Authorization', `Bearer ${adminToken}`),
    );
    expect(one.response.body.items).toHaveLength(1);
    expect(fifty.response.body.items).toHaveLength(50);
  });

  it('keeps GET /admin/audit-events constant from 1 to 50 results', async () => {
    const { one, fifty } = await expectConstantBudget(
      2,
      (a) => a.get('/admin/audit-events?limit=1').set('Authorization', `Bearer ${adminToken}`),
      (a) => a.get('/admin/audit-events?limit=50').set('Authorization', `Bearer ${adminToken}`),
    );
    expect(one.response.body.items).toHaveLength(1);
    expect(fifty.response.body.items).toHaveLength(50);
  });

  it('keeps GET /referrals/admin/queue constant from 1 to 50 referrals', async () => {
    const { one, fifty } = await expectConstantBudget(
      2,
      (a) =>
        a
          .get(`/referrals/admin/queue?targetDoctorId=${smallDoctorId}`)
          .set('Authorization', `Bearer ${adminToken}`),
      (a) =>
        a
          .get(`/referrals/admin/queue?targetDoctorId=${manyDoctorId}`)
          .set('Authorization', `Bearer ${adminToken}`),
    );
    expect(one.response.body).toHaveLength(1);
    expect(fifty.response.body).toHaveLength(50);
  });

  it('keeps GET /admin/orders/disputes constant from 1 to 50 disputes', async () => {
    const { one, fifty } = await expectConstantBudget(
      7,
      (a) => a.get('/admin/orders/disputes?limit=1').set('Authorization', `Bearer ${adminToken}`),
      (a) => a.get('/admin/orders/disputes?limit=50').set('Authorization', `Bearer ${adminToken}`),
    );
    expect(one.response.body.items).toHaveLength(1);
    expect(fifty.response.body.items).toHaveLength(50);
  });
});
