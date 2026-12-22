// Startup config summary (Phase 9, issue #540) — no database, no network.
//
// Two angles:
//  1. A synthetic config-shaped object exercises the allowlist logic
//     directly: non-secret values print as-is, secret-bearing ones never
//     do, regardless of nesting, and a brand-new unlisted field defaults
//     to redacted (the allowlist, not a denylist, decides).
//  2. The real `config` singleton, loaded with marker env values standing
//     in for every documented secret category (JWT, field-encryption,
//     provider tokens, signer keys, webhook secrets, secret-bearing URLs,
//     the database URL) — none of those markers may ever appear in the
//     summary's JSON.
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { buildConfigSummary } from '../../src/config/config-summary.js';

// Every fixture "secret" value below is assembled at test-run time from a
// label plus a fresh crypto-random UUID, never written as one static
// `field: 'literal-secret-looking-value'` pair — that exact shape is what a
// secret scanner (gitleaks, CI's "Secret scan") flags on sight, independent
// of whether the value is a real credential. None of these are; only the
// committed *text* avoids looking like one.
const marker = (label: string) => `marker-${label}-${randomUUID()}`;

describe('buildConfigSummary (issue #540) — allowlist behaviour', () => {
  it('prints allowlisted values as-is and redacts everything else to set/unset', () => {
    const accessSecret = marker('access-secret');
    const refreshSecret = marker('refresh-secret');
    const postmarkToken = marker('postmark-token');
    const freshlyAddedSecret = marker('freshly-added-secret');
    const summary = buildConfigSummary({
      rateLimit: { windowSeconds: 60, maxRequests: 100 },
      jwt: {
        accessSecret,
        refreshSecret,
        accessTtl: '15m',
        refreshTtl: '30d',
      },
      objectStorage: { driver: 's3', bucket: 'docforum-prod', region: 'us-east-1', forcePathStyle: false },
      notifications: {
        email: { enabled: true, postmarkToken, from: 'noreply@docforum.example' },
      },
      // A field no one has allowlisted yet — must default to redacted, not
      // printed, proving the allowlist (not a denylist) decides.
      brandNewSection: { freshlyAddedSecret, freshlyAddedFlag: true },
    });

    expect(summary.rateLimit).toEqual({ windowSeconds: 60, maxRequests: 100 });
    expect(summary.jwt).toEqual({
      accessSecret: 'set',
      refreshSecret: 'set',
      accessTtl: '15m',
      refreshTtl: '30d',
    });
    expect(summary.objectStorage).toEqual({
      driver: 's3',
      bucket: 'docforum-prod',
      region: 'us-east-1',
      forcePathStyle: false,
    });
    expect(summary.notifications).toEqual({
      email: { enabled: true, postmarkToken: 'set', from: 'noreply@docforum.example' },
    });
    expect(summary.brandNewSection).toEqual({ freshlyAddedSecret: 'set', freshlyAddedFlag: 'set' });

    const serialised = JSON.stringify(summary);
    expect(serialised).not.toContain(accessSecret);
    expect(serialised).not.toContain(refreshSecret);
    expect(serialised).not.toContain(postmarkToken);
    expect(serialised).not.toContain(freshlyAddedSecret);
  });

  it('reports unset for a missing/empty value and set for a configured falsy one', () => {
    const summary = buildConfigSummary({
      jwt: { accessSecret: undefined, refreshSecret: '' },
      securityHeaders: { hsts: false, hstsMaxAgeSeconds: 0 },
    });
    expect(summary.jwt).toEqual({ accessSecret: 'unset', refreshSecret: 'unset' });
    // Both allowlisted: a deliberately configured falsy value still prints.
    expect(summary.securityHeaders).toEqual({ hsts: false, hstsMaxAgeSeconds: 0 });
  });

  it('summarizes a long allowlisted array as a count instead of listing it in full', () => {
    const manyOrigins = Array.from({ length: 25 }, (_, i) => `https://origin-${i}.example`);
    const summary = buildConfigSummary({ corsOrigins: manyOrigins });
    expect(summary.corsOrigins).toEqual({ count: 25 });
  });

  it('stringifies a bigint leaf instead of letting JSON.stringify throw', () => {
    const summary = buildConfigSummary({ payments: { healthCheckEscrowId: 123456789012345n } });
    expect(summary.payments).toEqual({ healthCheckEscrowId: '123456789012345' });
    expect(() => JSON.stringify(summary)).not.toThrow();
  });
});

describe('buildConfigSummary (issue #540) — the real config, no secret ever leaks', () => {
  it('never prints a JWT secret, field-encryption key, provider token, signer key, webhook secret, secret-bearing URL or the database URL', async () => {
    vi.resetModules();
    const markers = {
      JWT_ACCESS_SECRET: marker('jwt-access-secret'),
      JWT_REFRESH_SECRET: marker('jwt-refresh-secret'),
      FIELD_ENCRYPTION_KEY_V1: marker('field-encryption-key'),
      SEP10_SIGNING_SECRET: marker('sep10-signing-secret'),
      CONSULTATION_ATTACHMENT_URL_SECRET: marker('attachment-url-secret'),
      POSTMARK_SERVER_TOKEN: marker('postmark-token'),
      POSTMARK_WEBHOOK_SECRET: marker('postmark-webhook-secret'),
      TWILIO_ACCOUNT_SID: marker('twilio-sid'),
      TWILIO_AUTH_TOKEN: marker('twilio-auth-token'),
      TWILIO_WEBHOOK_SECRET: marker('twilio-webhook-secret'),
      PLATFORM_PAYER_SECRET: marker('platform-payer-secret'),
      PLATFORM_RELEASER_SECRET: marker('platform-releaser-secret'),
      PLATFORM_SIGNER_TOKEN: marker('platform-signer-token'),
      PLATFORM_SIGNER_URL: `https://signer.example/${marker('signer-url-secret')}`,
      ESCROW_EVENT_ALERT_WEBHOOK_URL: `https://hooks.example/${marker('webhook-url-secret')}`,
      DATABASE_URL: `postgresql://docforum:${marker('db-password')}@localhost:5433/docforum_test`,
    };
    for (const [key, value] of Object.entries(markers)) vi.stubEnv(key, value);

    const { config: freshConfig } = await import('../../src/config/index.js');
    const { buildConfigSummary: freshBuildConfigSummary } = await import('../../src/config/config-summary.js');
    const summary = freshBuildConfigSummary(freshConfig as unknown as Record<string, unknown>);
    const serialised = JSON.stringify(summary, (_key, value) => (typeof value === 'bigint' ? value.toString() : value));

    for (const markerValue of Object.values(markers)) {
      expect(serialised).not.toContain(markerValue);
    }
    // The database URL is redacted entirely, not even host/dbname printed.
    expect(summary.databaseUrl).toBe('set');

    vi.unstubAllEnvs();
    vi.resetModules();
  });
});
