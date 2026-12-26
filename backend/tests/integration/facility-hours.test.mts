// Integration tests for facility opening hours and the openNow filter
// (issue #520): PATCH /facilities/me stores validated hours + IANA zone with
// the existing If-Match contract, GET /facilities/eligible returns them, and
// openNow filters in each facility's own time zone (leaving no-hours
// facilities as "unknown", included by default and excluded by openNow).
// Self-contained embedded Postgres on its own port (5505).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import EmbeddedPostgres from 'embedded-postgres';

const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 5505;
const runId = Date.now();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docforum-hours-pg-'));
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

describe('facility opening hours (issue #520)', () => {
  let app: App;
  let prisma: Prisma;
  let signAccessToken: (payload: { sub: string; role: 'facility' }) => string;
  let lagos: { profileId: string; token: string };
  let tokyo: { profileId: string; token: string };
  let unknown: { profileId: string };

  async function createFacility(label: string, city: string, withHours: boolean) {
    const user = await prisma.user.create({
      data: {
        email: `${label}-${runId}@hours-example.test`,
        passwordHash: 'not-used-in-this-test',
        role: 'facility',
        emailVerifiedAt: new Date(),
      },
    });
    const profile = await prisma.facilityProfile.create({
      data: {
        userId: user.id,
        name: `${city} Pharmacy`,
        type: 'pharmacy',
        ...(withHours
          ? {
              timeZone: label === 'lagos' ? 'Africa/Lagos' : 'Asia/Tokyo',
              openingHours: {
                monday: [{ open: '09:00', close: '17:00' }],
                friday: [{ open: '22:00', close: '02:00' }],
              },
            }
          : {}),
      },
    });
    await prisma.facilityCapability.create({
      data: { facilityProfileId: profile.id, capabilityType: 'medication_dispense', detail: 'general' },
    });
    return { profileId: profile.id, token: signAccessToken({ sub: user.id, role: 'facility' }) };
  }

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
    const appModule = await import('../../src/app.js');
    const dbModule = await import('../../src/db/prisma-client.js');
    const tokensModule = await import('../../src/modules/auth/services/tokens.js');
    app = appModule.createApp();
    prisma = dbModule.prisma;
    signAccessToken = tokensModule.signAccessToken;

    lagos = await createFacility('lagos', 'Lagos', true);
    tokyo = await createFacility('tokyo', 'Tokyo', true);
    unknown = await createFacility('unknown', 'Unknown', false);
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await pg.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('PATCH /facilities/me stores valid hours/timeZone with If-Match and returns them', async () => {
    const before = await request(app).get('/facilities/me').set('Authorization', `Bearer ${lagos.token}`);
    expect(before.status).toBe(200);
    expect(before.body.openingHours).toBeTruthy();
    expect(before.body.timeZone).toBe('Africa/Lagos');

    const updated = await request(app)
      .patch('/facilities/me')
      .set('Authorization', `Bearer ${lagos.token}`)
      .set('If-Match', before.headers.etag as string)
      .send({
        openingHours: { monday: ['08:30-18:00'], tuesday: [{ open: '09:00', close: '12:00' }] },
        timeZone: 'Africa/Lagos',
      });
    expect(updated.status).toBe(200);
    expect(updated.body.openingHours.monday).toEqual([{ open: '08:30', close: '18:00' }]);
    expect(updated.body.timeZone).toBe('Africa/Lagos');
    expect(updated.body.version).toBe(before.body.version + 1);
    const audit = await prisma.auditEvent.findFirstOrThrow({
      where: { entityType: 'FacilityProfile', entityId: lagos.profileId, action: 'facility.profile_updated' },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit.metadata).toMatchObject({ fieldsChanged: 'openingHours,timeZone' });
  });

  it('rejects bad hours, an invalid zone, and hours without a time zone', async () => {
    const current = await request(app).get('/facilities/me').set('Authorization', `Bearer ${tokyo.token}`);
    const etag = current.headers.etag as string;
    const patch = (body: unknown) =>
      request(app).patch('/facilities/me').set('Authorization', `Bearer ${tokyo.token}`).set('If-Match', etag).send(body as object);

    expect((await patch({ openingHours: { monday: [{ open: '9:00', close: '17:00' }] } })).status).toBe(400);
    expect((await patch({ openingHours: { monday: [{ open: '09:00', close: '09:00' }] } })).status).toBe(400);
    expect((await patch({ timeZone: 'Japan/Tokyo' })).status).toBe(400);
    // Clearing the zone while hours remain is refused; clearing both works.
    const clearedZone = await patch({ timeZone: null });
    expect(clearedZone.status).toBe(400);
    expect(clearedZone.body.code).toBe('INVALID_TIME_ZONE');
  });

  it('returns openingHours and timeZone on eligible rows and filters openNow in the facility zone', async () => {
    // Restore Tokyo's known schedule (the previous test's rejected writes changed nothing).
    const base = await request(app).get('/facilities/eligible?type=pharmacy');
    expect(base.status).toBe(200);
    const byId = new Map(base.body.facilities.map((row: { facilityId: string }) => [row.facilityId, row]));
    expect(byId.get(lagos.profileId)).toMatchObject({ timeZone: 'Africa/Lagos', openingHours: { monday: [{ open: '08:30', close: '18:00' }] } });
    expect(byId.get(tokyo.profileId)).toMatchObject({ timeZone: 'Asia/Tokyo' });
    expect(byId.get(unknown.profileId)).toMatchObject({ openingHours: null, timeZone: null });
    expect(base.body.facilities).toHaveLength(3);

    // Monday 2026-12-21 09:00 UTC: Lagos 10:00 (open 08:30-18:00), Tokyo 18:00 (closed 17:00).
    const lagosOpen = await request(app).get('/facilities/eligible?type=pharmacy&at=2026-12-21T09:00:00Z&openNow=true');
    expect(lagosOpen.status).toBe(200);
    expect(lagosOpen.body.facilities.map((row: { facilityId: string }) => row.facilityId)).toEqual([lagos.profileId]);

    // Monday 2026-12-21 01:00 UTC: Lagos 02:00 closed, Tokyo 10:00 open.
    const tokyoOpen = await request(app).get('/facilities/eligible?type=pharmacy&at=2026-12-21T01:00:00Z&openNow=true');
    expect(tokyoOpen.body.facilities.map((row: { facilityId: string }) => row.facilityId)).toEqual([tokyo.profileId]);

    // openNow=false is the same as omitting it: unknown is still included.
    const explicitFalse = await request(app).get('/facilities/eligible?type=pharmacy&at=2026-12-21T09:00:00Z&openNow=false');
    expect(explicitFalse.body.facilities).toHaveLength(3);
  });

  it('applies limit after openNow filtering so a closed row cannot hide an open one', async () => {
    const res = await request(app).get('/facilities/eligible?type=pharmacy&at=2026-12-21T09:00:00Z&openNow=true&limit=1');
    expect(res.status).toBe(200);
    expect(res.body.facilities).toHaveLength(1);
    expect(res.body.facilities[0].facilityId).toBe(lagos.profileId);
  });

  it('Etags still guard opening-hours updates and clearing hours keeps the zone optional', async () => {
    const current = await request(app).get('/facilities/me').set('Authorization', `Bearer ${lagos.token}`);
    const stale = await request(app)
      .patch('/facilities/me')
      .set('Authorization', `Bearer ${lagos.token}`)
      .set('If-Match', `"${current.body.version + 10}"`)
      .send({ openingHours: null, timeZone: null });
    expect(stale.status).toBe(412);

    const cleared = await request(app)
      .patch('/facilities/me')
      .set('Authorization', `Bearer ${lagos.token}`)
      .set('If-Match', current.headers.etag as string)
      .send({ openingHours: null, timeZone: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.openingHours).toBeNull();
    expect(cleared.body.timeZone).toBeNull();

    const openNow = await request(app).get('/facilities/eligible?type=pharmacy&at=2026-12-21T01:00:00Z&openNow=true');
    expect(openNow.body.facilities.map((row: { facilityId: string }) => row.facilityId)).toEqual([tokyo.profileId]);
  });
});
