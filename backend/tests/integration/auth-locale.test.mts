// Preferred language (Phase 9, issue #468) — integration test.
//
// Proves the property the issue is about, end to end: a user who signed up
// from an English browser can switch to French, and from then on sees error
// messages in French (after the access token is replaced, which is what the
// service documents) and receives password-reset email in French (at once,
// because email reads `User.locale` from the database).
//
// Self-contained like password-reset.test.mts: throws away its own Postgres
// on a port of its own, because vitest runs files in parallel.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import EmbeddedPostgres from 'embedded-postgres';

const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 5463;
const runId = Date.now();

// One reset request in this file; keep the per-email and per-IP budgets out of
// the way so the assertion is about the language, not a 429.
process.env.PASSWORD_RESET_REQUESTS_PER_EMAIL_PER_HOUR = '1000';
process.env.PASSWORD_RESET_REQUESTS_PER_IP_PER_HOUR = '1000';
process.env.DATABASE_URL = `postgresql://docforum:docforum@localhost:${PORT}/docforum_test`;

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docforum-locale-pg-'));
const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'docforum',
  password: 'docforum',
  port: PORT,
  persistent: false,
});

const databaseUrl = `postgresql://docforum:docforum@localhost:${PORT}/docforum_test`;

const ENGLISH_UNSUPPORTED =
  'That language is not supported. Supported languages are English and French.';
const FRENCH_UNSUPPORTED =
  "Cette langue n'est pas prise en charge. Les langues prises en charge sont l'anglais et le français.";
const FRENCH_RESET_SUBJECT = 'Réinitialisez votre mot de passe DocForum';

type App = ReturnType<typeof import('../../src/app.js').createApp>;

describe('preferred language (Phase 9, issue #468)', () => {
  let app: App;
  let prisma: typeof import('../../src/db/prisma-client.js').prisma;
  let sent: { to: string; subject: string; body: string }[];

  const email = `locale-${runId}@example.com`;
  const password = 'locale-test-password-1';

  let accessToken: string;
  let refreshCookie: string;
  let csrfToken: string;

  function changeLocale(token: string, locale: string) {
    return request(app)
      .patch('/auth/me/locale')
      .set('Authorization', `Bearer ${token}`)
      .send({ locale });
  }

  beforeAll(async () => {
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('docforum_test');

    execFileSync(process.execPath, [path.join(BACKEND_ROOT, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
      cwd: BACKEND_ROOT,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    });

    const [appModule, dbModule, notificationsModule] = await Promise.all([
      import('../../src/app.js'),
      import('../../src/db/prisma-client.js'),
      import('../../src/modules/notifications/services/index.js'),
    ]);
    app = appModule.createApp();
    prisma = dbModule.prisma;

    sent = [];
    notificationsModule.setNotificationChannel({
      async send(message) {
        sent.push(message);
      },
    });

    // Signed up from an English browser, like the user in the issue.
    const signup = await request(app)
      .post('/auth/signup')
      .set('Accept-Language', 'en-GB,en;q=0.9')
      .send({ role: 'patient', email, password, fullName: 'Locale Tester' });
    expect(signup.status).toBe(200);
    expect(signup.body.user.locale).toBe('en');
    accessToken = signup.body.accessToken;
    refreshCookie = signup.headers['set-cookie']?.[0] as unknown as string;
    csrfToken = signup.body.csrfToken;
  }, 240_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await pg.stop();
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Temporary directory cleanup can fail on Windows; nothing depends on it.
    }
  });

  it('rejects an unsupported locale with 400 UNSUPPORTED_LOCALE', async () => {
    const res = await changeLocale(accessToken, 'de');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('UNSUPPORTED_LOCALE');

    // Nothing was written.
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.locale).toBe('en');
  });

  it('stores the new locale and bumps User.version', async () => {
    const before = await prisma.user.findUniqueOrThrow({ where: { email } });

    const res = await changeLocale(accessToken, 'fr');
    expect(res.status).toBe(200);
    expect(res.body.locale).toBe('fr');
    expect(res.body.version).toBe(before.version + 1);

    const after = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(after.locale).toBe('fr');
    expect(after.version).toBe(before.version + 1);
  });

  it('localises error responses once the access token carries the new locale', async () => {
    // The change is documented as taking effect for error messages on the
    // next access token: the current one still says `en`.
    const oldToken = await changeLocale(accessToken, 'de');
    expect(oldToken.status).toBe(400);
    expect(oldToken.body.message).toBe(ENGLISH_UNSUPPORTED);

    const refreshed = await request(app)
      .post('/auth/refresh')
      .set('Cookie', refreshCookie)
      .set('X-CSRF-Token', csrfToken);
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.user.locale).toBe('fr');
    refreshCookie = refreshed.headers['set-cookie']?.[0] as unknown as string;
    csrfToken = refreshed.body.csrfToken;

    // The JWT itself carries the new locale, not just the user object.
    const payload = JSON.parse(
      Buffer.from(refreshed.body.accessToken.split('.')[1], 'base64url').toString('utf8'),
    ) as { locale?: string };
    expect(payload.locale).toBe('fr');

    const frenchToken = refreshed.body.accessToken as string;
    const localised = await changeLocale(frenchToken, 'de');
    expect(localised.status).toBe(400);
    expect(localised.body.code).toBe('UNSUPPORTED_LOCALE');
    expect(localised.body.message).toBe(FRENCH_UNSUPPORTED);
  });

  it('sends the next password-reset email in the new language', async () => {
    const before = sent.length;
    const res = await request(app)
      .post('/auth/password-reset/request')
      .set('Accept-Language', 'en-GB')
      .send({ email });
    expect(res.status).toBe(202);

    expect(sent.length).toBe(before + 1);
    expect(sent.at(-1)?.to).toBe(email);
    expect(sent.at(-1)?.subject).toBe(FRENCH_RESET_SUBJECT);
  });
});
