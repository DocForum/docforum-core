// Integration test for the object-storage fallback path of patient exports
// (issue #514): with OBJECT_STORAGE_DRIVER=none, generation still uses
// PatientExportChunk rows, downloads stream from them, and expiry cleanup
// deletes them. The object-storage path is covered by patient-export.test.mts.
// Self-contained embedded Postgres on its own port (5504).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import EmbeddedPostgres from 'embedded-postgres';

const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 5504;
const runId = Date.now();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docforum-export-fallback-pg-'));
const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'docforum',
  password: 'docforum',
  port: PORT,
  persistent: false,
});
const databaseUrl = `postgresql://docforum:docforum@localhost:${PORT}/docforum_test`;

type App = ReturnType<typeof import('../../src/app.js').createApp>;
type Prisma = typeof import('../../src/db/prisma-client.js').prisma;

describe('patient export chunk fallback (OBJECT_STORAGE_DRIVER=none)', () => {
  let app: App;
  let prisma: Prisma;
  let patients: typeof import('../../src/modules/patients/services/index.js');
  let token: string;

  beforeAll(async () => {
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('docforum_test');
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: BACKEND_ROOT,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    });
    process.env.DATABASE_URL = databaseUrl;
    process.env.PATIENT_EXPORT_PAGE_SIZE = '7';
    process.env.PATIENT_EXPORT_CHUNK_BYTES = '1024';
    process.env.PATIENT_EXPORT_TTL_HOURS = '24';
    process.env.OBJECT_STORAGE_DRIVER = 'none';

    const appModule = await import('../../src/app.js');
    const dbModule = await import('../../src/db/prisma-client.js');
    const tokensModule = await import('../../src/modules/auth/services/tokens.js');
    patients = await import('../../src/modules/patients/services/index.js');
    app = appModule.createApp();
    prisma = dbModule.prisma;

    const user = await prisma.user.create({
      data: {
        email: `fallback-${runId}@example.com`,
        passwordHash: 'unused',
        role: 'patient',
        emailVerifiedAt: new Date(),
      },
    });
    await prisma.patientProfile.create({
      data: { userId: user.id, fullName: 'Fallback Patient' },
    });
    token = tokensModule.signAccessToken({ sub: user.id, role: 'patient' });
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await pg.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('generates, downloads and expires through Postgres chunks when driver is none', async () => {
    const created = await request(app).post('/patients/me/export').set('Authorization', `Bearer ${token}`);
    expect(created.status).toBe(202);
    const exportId = created.body.id as string;
    expect(await patients.processExport(exportId)).toBe('ready');

    const record = await prisma.patientExport.findUniqueOrThrow({ where: { id: exportId } });
    expect(record.bundleObjectKey).toBeNull();
    expect(record.bundleContentType).toBeNull();
    expect(record.chunkCount).toBeGreaterThan(0);
    expect(await prisma.patientExportChunk.count({ where: { exportId } })).toBe(record.chunkCount);

    const res = await request(app)
      .get(`/patients/me/export/${exportId}/download`)
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((stream, callback) => {
        let data = '';
        stream.setEncoding('utf8');
        stream.on('data', (chunk: string) => (data += chunk));
        stream.on('end', () => callback(null, data));
      });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body as string).exportId).toBe(exportId);

    const later = new Date(Date.now() + 25 * 60 * 60 * 1000);
    const expired = await patients.expireExports(later);
    expect(expired.expired).toBeGreaterThanOrEqual(1);
    expect((await prisma.patientExport.findUniqueOrThrow({ where: { id: exportId } })).status).toBe('expired');
    expect(await prisma.patientExportChunk.count({ where: { exportId } })).toBe(0);
  });
});
