// `GET /lab-tests` query validation (issue #519) — integration coverage
// against a real Postgres.
//
// Before this fix, `Number(req.query.limit)` on a non-numeric `limit` is
// `NaN`; `Math.min(Math.max(NaN, 1), 100)` is still `NaN`; and
// `catalog.slice(0, NaN)` is `[]` — so `GET /lab-tests?limit=abc` answered
// 200 with an empty list instead of a 400. This file proves every bad input
// is now a 400 `VALIDATION_FAILED`, and that valid input still works.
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
const PORT = 5504; // unique per integration file
const runId = Date.now();

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docforum-lab-tests-search-pg-'));
const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'docforum',
  password: 'docforum',
  port: PORT,
  persistent: false,
});

const databaseUrl = `postgresql://docforum:docforum@localhost:${PORT}/docforum_lab_tests_search_test`;
process.env.DATABASE_URL = databaseUrl;

type App = ReturnType<typeof import('../../src/app.js').createApp>;
type Prisma = typeof import('../../src/db/prisma-client.js').prisma;

describe('GET /lab-tests query validation (issue #519)', () => {
  let app: App;
  let prisma: Prisma;
  let token: string;

  beforeAll(async () => {
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('docforum_lab_tests_search_test');
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: BACKEND_ROOT,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    });

    const appModule = await import('../../src/app.js');
    const dbModule = await import('../../src/db/prisma-client.js');
    app = appModule.createApp();
    prisma = dbModule.prisma;

    const user = await prisma.user.create({
      data: { email: `lab519-${runId}@example.com`, passwordHash: 'x', role: 'patient', emailVerifiedAt: new Date() },
    });
    token = jwt.sign({ sub: user.id, role: 'patient' }, 'test-access-secret', { expiresIn: '15m' });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await pg.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('requires authentication', async () => {
    const res = await request(app).get('/lab-tests');
    expect(res.status).toBe(401);
  });

  it('lists the catalog with no params, in the unchanged { labTests: [...] } shape', async () => {
    const res = await request(app).get('/lab-tests').set('Authorization', `Bearer ${token}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(Array.isArray(res.body.labTests)).toBe(true);
    expect(res.body.labTests.length).toBeGreaterThan(0);
    expect(res.body.labTests[0]).toMatchObject({ code: expect.any(String), name: expect.any(String) });
  });

  it('searches by code/name/category, case-insensitively', async () => {
    const res = await request(app).get('/lab-tests?q=complete blood').set('Authorization', `Bearer ${token}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.labTests.some((t: { code: string }) => t.code === 'CBC')).toBe(true);
  });

  it('rejects a non-numeric limit with 400 VALIDATION_FAILED instead of an empty 200', async () => {
    const res = await request(app).get('/lab-tests?limit=abc').set('Authorization', `Bearer ${token}`);
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('rejects limit=0 (below the 1..100 range)', async () => {
    const res = await request(app).get('/lab-tests?limit=0').set('Authorization', `Bearer ${token}`);
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('rejects limit=1000 (above the 1..100 range)', async () => {
    const res = await request(app).get('/lab-tests?limit=1000').set('Authorization', `Bearer ${token}`);
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('rejects an unknown query parameter', async () => {
    const res = await request(app).get('/lab-tests?bogus=1').set('Authorization', `Bearer ${token}`);
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });
});
