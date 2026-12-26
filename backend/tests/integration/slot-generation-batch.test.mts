// Batch slot generation (issue #493): the same single-day generation rules
// applied to an explicit list of dates in one request. Not a recurrence
// engine (PRD §8.3.6) — every date still goes through buildSlotRanges.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import EmbeddedPostgres from 'embedded-postgres';
import { installEmailCapture, makeAdmin, makeDoctor, resetEmailSenderFixture } from './helpers/fixtures.mjs';

const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 5506;
const runId = Date.now();

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docforum-slot-batch-pg-'));
const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'docforum',
  password: 'docforum',
  port: PORT,
  persistent: false,
  initdbFlags: ['--encoding=UTF8'],
});
const databaseUrl = `postgresql://docforum:docforum@localhost:${PORT}/docforum_slot_batch_test`;

const isoDay = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

describe('batch slot generation', () => {
  let app: ReturnType<typeof import('../../src/app.js').createApp>;
  let prisma: typeof import('../../src/db/prisma-client.js').prisma;
  const emailedTokens = new Map<string, string>();
  let admin: { accessToken: string; userId: string };
  let doctor: Awaited<ReturnType<typeof makeDoctor>>;
  let other: Awaited<ReturnType<typeof makeDoctor>>;

  beforeAll(async () => {
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('docforum_slot_batch_test');
    execFileSync(process.execPath, [path.join(BACKEND_ROOT, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
      cwd: BACKEND_ROOT,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    });
    process.env.DATABASE_URL = databaseUrl;
    app = (await import('../../src/app.js')).createApp();
    prisma = (await import('../../src/db/prisma-client.js')).prisma;
    await installEmailCapture(emailedTokens);
    admin = await makeAdmin(app, prisma, emailedTokens, runId);
    doctor = await makeDoctor(app, prisma, emailedTokens, runId);
    other = await makeDoctor(app, prisma, emailedTokens, runId + 1);
  }, 240_000);

  afterAll(async () => {
    await resetEmailSenderFixture();
    await prisma?.$disconnect();
    await pg.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  function generateBatch(d: typeof doctor, body: Record<string, unknown>) {
    return request(app)
      .post(`/availability/doctors/${d.profileId}/slots/generate-batch`)
      .set('Authorization', `Bearer ${d.accessToken}`)
      .send(body);
  }

  it('generates the same window across several dates in one request', async () => {
    const dates = [isoDay(1), isoDay(2), isoDay(3)];
    const res = await generateBatch(doctor, { dates, startHour: 8, endHour: 10, slotLengthMinutes: 30 });
    expect(res.status).toBe(201);
    expect(res.body.results).toHaveLength(3);
    for (const dayResult of res.body.results) {
      expect(dayResult.created).toBe(4); // 2 hours / 30 minutes
      expect(dayResult.skippedOverlapping).toBe(0);
      expect(dayResult.skippedClosed).toBe(false);
    }

    const slotCount = await prisma.availabilitySlot.count({ where: { doctorProfileId: doctor.profileId } });
    expect(slotCount).toBe(12);
  });

  it('rejects a duplicate date in the batch with 400 and writes nothing', async () => {
    const date = isoDay(10);
    const before = await prisma.availabilitySlot.count({ where: { doctorProfileId: other.profileId } });
    const res = await generateBatch(other, { dates: [date, date], startHour: 8, endHour: 9, slotLengthMinutes: 30 });
    expect(res.status).toBe(400);
    const after = await prisma.availabilitySlot.count({ where: { doctorProfileId: other.profileId } });
    expect(after).toBe(before);
  });

  it('rejects a date in the past with 400 and writes nothing for the whole batch', async () => {
    const before = await prisma.availabilitySlot.count({ where: { doctorProfileId: other.profileId } });
    const res = await generateBatch(other, {
      dates: [isoDay(-1), isoDay(11)],
      startHour: 8,
      endHour: 9,
      slotLengthMinutes: 30,
    });
    expect(res.status).toBe(400);
    const after = await prisma.availabilitySlot.count({ where: { doctorProfileId: other.profileId } });
    expect(after).toBe(before);
  });

  it('skips a date covered by a closure and reports it, without failing the rest of the batch', async () => {
    const closedDate = isoDay(20);
    const openDate = isoDay(21);

    const closure = await request(app)
      .post('/availability/admin/closures')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ scope: 'platform', startDate: closedDate, endDate: closedDate, reason: 'Batch generation test closure' });
    expect(closure.status).toBe(201);

    const res = await generateBatch(other, {
      dates: [closedDate, openDate],
      startHour: 8,
      endHour: 9,
      slotLengthMinutes: 30,
    });
    expect(res.status).toBe(201);
    const closedResult = res.body.results.find((r: { date: string }) => r.date === closedDate);
    const openResult = res.body.results.find((r: { date: string }) => r.date === openDate);
    expect(closedResult.created).toBe(0);
    expect(closedResult.skippedClosed).toBe(true);
    expect(openResult.created).toBe(2);
  });

  it('skips an overlapping date against existing slots and reports it, without failing the rest', async () => {
    const existingDate = isoDay(30);
    const freshDate = isoDay(31);

    const first = await generateBatch(other, {
      dates: [existingDate],
      startHour: 8,
      endHour: 9,
      slotLengthMinutes: 30,
    });
    expect(first.status).toBe(201);

    const second = await generateBatch(other, {
      dates: [existingDate, freshDate],
      startHour: 8,
      endHour: 9,
      slotLengthMinutes: 30,
    });
    expect(second.status).toBe(201);
    const existingResult = second.body.results.find((r: { date: string }) => r.date === existingDate);
    const freshResult = second.body.results.find((r: { date: string }) => r.date === freshDate);
    expect(existingResult.created).toBe(0);
    expect(existingResult.skippedOverlapping).toBe(2);
    expect(freshResult.created).toBe(2);
  });

  it('requires the same doctor-ownership authorization as the single-day route', async () => {
    const res = await generateBatch(
      { ...doctor, accessToken: other.accessToken },
      { dates: [isoDay(40)], startHour: 8, endHour: 9, slotLengthMinutes: 30 },
    );
    expect(res.status).toBe(403);
  });
});
