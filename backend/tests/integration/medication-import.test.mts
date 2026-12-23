// Integration tests for issue #532: the medication importer
// (scripts/import-medications.mjs) against real fixture files and a real
// Postgres — never the openFDA network path.
//
// What this file proves:
//   1. a fresh --file import inserts every well-formed row;
//   2. re-running against a file with one changed strength (same
//      external_code) updates the catalog row in place — no duplicate;
//   3. --dry-run writes nothing;
//   4. a malformed row (missing generic name or form) is skipped and
//      counted, never a hard failure — matching the script's own
//      documented behaviour (see its top-of-file comment);
//   5. re-importing a renamed medication never rewrites an already-issued
//      PrescriptionItem's drugName snapshot (hard rule: the snapshot is the
//      item's own data).
//
// Self-contained, its own embedded Postgres on its own port (5504), same
// pattern as the other integration suites.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import EmbeddedPostgres from 'embedded-postgres';
import { consultationRitual, installEmailCapture, makeDoctor, makePatient } from './helpers/fixtures.mjs';

const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURES_DIR = path.resolve(BACKEND_ROOT, 'tests/fixtures/medications');
const PORT = 5504;
const runId = Date.now();

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docforum-medication-import-pg-'));
const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'docforum',
  password: 'docforum',
  port: PORT,
  persistent: false,
});
const databaseUrl = `postgresql://docforum:docforum@localhost:${PORT}/docforum_test`;
process.env.DATABASE_URL = databaseUrl;

describe('issue #532: medication importer against fixture files', () => {
  let app: ReturnType<typeof import('../../src/app.js').createApp>;
  let prisma: typeof import('../../src/db/prisma-client.js').prisma;
  let importMedications: typeof import('../../scripts/import-medications.mjs').main;
  const emailedTokens = new Map<string, string>();

  beforeAll(async () => {
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('docforum_test');
    execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['prisma', 'migrate', 'deploy'], {
      cwd: BACKEND_ROOT,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    });

    const appModule = await import('../../src/app.js');
    const dbModule = await import('../../src/db/prisma-client.js');
    const importerModule = await import('../../scripts/import-medications.mjs');
    app = appModule.createApp();
    prisma = dbModule.prisma;
    importMedications = importerModule.main;
    await installEmailCapture(emailedTokens);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await pg.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('inserts every well-formed row from a CSV file', async () => {
    await importMedications(['--file', path.join(FIXTURES_DIR, 'sample.csv')]);

    const amox = await prisma.medication.findUniqueOrThrow({ where: { externalCode: 'NDC-FIXTURE-AMOX' } });
    expect(amox).toMatchObject({ genericName: 'Amoxicillin', strength: '500 mg', form: 'capsule', route: 'oral' });
    const ibu = await prisma.medication.findUniqueOrThrow({ where: { externalCode: 'NDC-FIXTURE-IBU' } });
    expect(ibu).toMatchObject({ genericName: 'Ibuprofen', strength: '200 mg' });
  });

  it('skips a row missing the generic name or the form, without failing the run', async () => {
    const before = await prisma.medication.count();
    await importMedications(['--file', path.join(FIXTURES_DIR, 'sample.csv')]);
    const after = await prisma.medication.count();
    // Re-running the same fixture upserts the two good rows (no growth) and
    // never creates rows for the missing-name / missing-form rows.
    expect(after).toBe(before);
    expect(await prisma.medication.findFirst({ where: { externalCode: 'NDC-FIXTURE-MISSING-NAME' } })).toBeNull();
    expect(await prisma.medication.findFirst({ where: { externalCode: 'NDC-FIXTURE-MISSING-FORM' } })).toBeNull();
  });

  it('updates a catalog row in place on a changed strength, without duplicating it', async () => {
    const before = await prisma.medication.count();
    await importMedications(['--file', path.join(FIXTURES_DIR, 'sample-updated.csv')]);
    const after = await prisma.medication.count();
    expect(after).toBe(before); // updated, not appended

    const amox = await prisma.medication.findUniqueOrThrow({ where: { externalCode: 'NDC-FIXTURE-AMOX' } });
    expect(amox.strength).toBe('875 mg');
    expect(await prisma.medication.count({ where: { externalCode: 'NDC-FIXTURE-AMOX' } })).toBe(1);
  });

  it('--dry-run writes nothing', async () => {
    const before = await prisma.medication.count();
    await importMedications(['--file', path.join(FIXTURES_DIR, 'sample.json'), '--dry-run']);
    const after = await prisma.medication.count();
    expect(after).toBe(before);
    expect(await prisma.medication.findFirst({ where: { externalCode: 'NDC-FIXTURE-LISI' } })).toBeNull();
  });

  it('accepts a JSON fixture file the same way as CSV', async () => {
    await importMedications(['--file', path.join(FIXTURES_DIR, 'sample.json')]);
    const lisinopril = await prisma.medication.findUniqueOrThrow({ where: { externalCode: 'NDC-FIXTURE-LISI' } });
    expect(lisinopril).toMatchObject({ genericName: 'Lisinopril', strength: '10 mg' });
  });

  it('never rewrites an already-issued PrescriptionItem.drugName after a re-import renames the medication', async () => {
    const doctor = await makeDoctor(app, prisma, emailedTokens, runId);
    const patient = await makePatient(app, emailedTokens, runId);
    const { consultationId } = await consultationRitual(app, patient, doctor);

    const renamed = await prisma.medication.findUniqueOrThrow({ where: { externalCode: 'NDC-FIXTURE-ATOR' } });
    expect(renamed.genericName).toBe('Atorvastatin'); // from the earlier JSON import

    const facilityUser = await prisma.user.create({
      data: { email: `med532-pharmacy-${runId}@example.com`, passwordHash: 'x', role: 'facility', emailVerifiedAt: new Date() },
    });
    const pharmacy = await prisma.facilityProfile.create({ data: { userId: facilityUser.id, name: `Pharmacy ${runId}`, type: 'pharmacy' } });

    const issued = await request(app)
      .post(`/orders/consultations/${consultationId}/prescriptions`)
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .send({
        facilityProfileId: pharmacy.id,
        amountStroops: '1500000',
        items: [{ medicationId: renamed.id, dosage: '20 mg', frequency: 'once daily', duration: '30 days', quantity: 30, unit: 'tablet' }],
      });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    const item = await prisma.prescriptionItem.findFirstOrThrow({ where: { medicationId: renamed.id } });
    expect(item.drugName).toContain('Atorvastatin');

    // Re-import the same external code under a different generic name.
    const renameFixture = path.join(os.tmpdir(), `medication-rename-${runId}.json`);
    fs.writeFileSync(
      renameFixture,
      JSON.stringify([{ genericName: 'Atorvastatin Calcium', strength: '20 mg', form: 'tablet', route: 'oral', externalCode: 'NDC-FIXTURE-ATOR' }]),
    );
    await importMedications(['--file', renameFixture]);
    fs.rmSync(renameFixture, { force: true });

    const updatedCatalogRow = await prisma.medication.findUniqueOrThrow({ where: { externalCode: 'NDC-FIXTURE-ATOR' } });
    expect(updatedCatalogRow.genericName).toBe('Atorvastatin Calcium'); // catalog moved on

    const sameItem = await prisma.prescriptionItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(sameItem.drugName).toBe(item.drugName); // snapshot untouched
    expect(sameItem.drugName).toContain('Atorvastatin');
    expect(sameItem.drugName).not.toContain('Calcium');
  });
});
