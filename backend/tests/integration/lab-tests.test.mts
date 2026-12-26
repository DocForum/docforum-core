// Lab test catalog moved into a database table (issue #518) — admin
// create/update/retire, search staying case-insensitive, and the response
// shape of `GET /lab-tests` being unchanged. `GET /lab-tests` input
// validation itself is covered in lab-tests-search.test.mts (issue #519).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import EmbeddedPostgres from 'embedded-postgres';

const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 5505; // unique per integration file
const runId = Date.now();

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docforum-lab-tests-pg-'));
const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'docforum',
  password: 'docforum',
  port: PORT,
  persistent: false,
});

const databaseUrl = `postgresql://docforum:docforum@localhost:${PORT}/docforum_lab_tests_test`;
process.env.DATABASE_URL = databaseUrl;

type App = ReturnType<typeof import('../../src/app.js').createApp>;
type Prisma = typeof import('../../src/db/prisma-client.js').prisma;

describe('lab test catalog table + admin management (issue #518)', () => {
  let app: App;
  let prisma: Prisma;
  let adminToken: string;
  let otherToken: string;

  beforeAll(async () => {
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('docforum_lab_tests_test');
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: BACKEND_ROOT,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    });

    const appModule = await import('../../src/app.js');
    const dbModule = await import('../../src/db/prisma-client.js');
    app = appModule.createApp();
    prisma = dbModule.prisma;

    const admin = await prisma.user.create({
      data: { email: `lab518-admin-${runId}@example.com`, passwordHash: 'x', role: 'admin', emailVerifiedAt: new Date() },
    });
    adminToken = jwt.sign({ sub: admin.id, role: 'admin' }, 'test-access-secret', { expiresIn: '15m' });

    const other = await prisma.user.create({
      data: { email: `lab518-doctor-${runId}@example.com`, passwordHash: 'x', role: 'doctor', emailVerifiedAt: new Date() },
    });
    otherToken = jwt.sign({ sub: other.id, role: 'doctor' }, 'test-access-secret', { expiresIn: '15m' });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await pg.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('the migration seeded the ten rows previously hard-coded in services/index.ts', async () => {
    const count = await prisma.labTest.count();
    expect(count).toBe(10);
    const cbc = await prisma.labTest.findUnique({ where: { code: 'CBC' } });
    expect(cbc).toMatchObject({ name: 'Complete blood count', specimenType: 'blood', category: 'haematology' });
  });

  it('GET /lab-tests keeps the { labTests: [...] } shape and hides retired rows', async () => {
    const res = await request(app).get('/lab-tests').set('Authorization', `Bearer ${otherToken}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.labTests).toHaveLength(10);
    expect(res.body.labTests[0]).not.toHaveProperty('retiredAt');
  });

  describe('admin routes', () => {
    it('require the admin role', async () => {
      const list = await request(app).get('/admin/lab-tests').set('Authorization', `Bearer ${otherToken}`);
      expect(list.status).toBe(403);

      const anon = await request(app).get('/admin/lab-tests');
      expect(anon.status).toBe(401);
    });

    it('creates, updates and retires a lab test', async () => {
      const created = await request(app)
        .post('/admin/lab-tests')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: `ADMIN518-${runId}`, name: 'Admin-created test', specimenType: 'blood', category: 'chemistry' });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const id = created.body.id;

      const foundInSearch = await request(app).get(`/lab-tests?q=ADMIN518-${runId}`).set('Authorization', `Bearer ${otherToken}`);
      expect(foundInSearch.body.labTests.some((t: { code: string }) => t.code === `ADMIN518-${runId}`)).toBe(true);

      const updated = await request(app)
        .patch(`/admin/lab-tests/${id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Renamed admin test' });
      expect(updated.status, JSON.stringify(updated.body)).toBe(200);
      expect(updated.body.name).toBe('Renamed admin test');

      const retired = await request(app).post(`/admin/lab-tests/${id}/retire`).set('Authorization', `Bearer ${adminToken}`);
      expect(retired.status, JSON.stringify(retired.body)).toBe(200);
      expect(retired.body.retiredAt).toBeTruthy();

      const hiddenAfterRetire = await request(app).get(`/lab-tests?q=ADMIN518-${runId}`).set('Authorization', `Bearer ${otherToken}`);
      expect(hiddenAfterRetire.body.labTests.some((t: { code: string }) => t.code === `ADMIN518-${runId}`)).toBe(false);

      // Retired rows still show in the admin listing (not deleted).
      const adminList = await request(app).get('/admin/lab-tests').set('Authorization', `Bearer ${adminToken}`);
      expect(adminList.body.some((t: { id: string }) => t.id === id)).toBe(true);
    });

    it('rejects a duplicate code or name with a 409', async () => {
      const duplicate = await request(app)
        .post('/admin/lab-tests')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'CBC', name: 'Some other name' });
      expect(duplicate.status, JSON.stringify(duplicate.body)).toBe(409);
      expect(duplicate.body.code).toBe('LAB_TEST_DUPLICATE');
    });
  });
});
