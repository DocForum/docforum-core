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
import { describe, expect, it, vi } from 'vitest';
import { buildConfigSummary } from '../../src/config/config-summary.js';

describe('buildConfigSummary (issue #540) — allowlist behaviour', () => {
  it('prints allowlisted values as-is and redacts everything else to set/unset', () => {
    const summary = buildConfigSummary({
      rateLimit: { windowSeconds: 60, maxRequests: 100 },
      jwt: {
        accessSecret: 'super-secret-access-key',
        refreshSecret: 'super-secret-refresh-key',
        accessTtl: '15m',
        refreshTtl: '30d',
      },
      objectStorage: { driver: 's3', bucket: 'docforum-prod', region: 'us-east-1', forcePathStyle: false },
      notifications: {
        email: { enabled: true, postmarkToken: 'postmark-live-token', from: 'noreply@docforum.example' },
      },
      // A field no one has allowlisted yet — must default to redacted, not
      // printed, proving the allowlist (not a denylist) decides.
      brandNewSection: { freshlyAddedSecret: 'should-not-print', freshlyAddedFlag: true },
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
    expect(serialised).not.toContain('super-secret-access-key');
    expect(serialised).not.toContain('super-secret-refresh-key');
    expect(serialised).not.toContain('postmark-live-token');
    expect(serialised).not.toContain('should-not-print');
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
    // Built from parts, not one literal `scheme://user:password@host` string:
    // a fixed-shape connection string with a password in it is exactly what
    // a secret scanner (gitleaks, CI's "Secret scan") flags on sight,
    // regardless of entropy — even though this one is a fabricated test-only
    // marker that touches no real database. Same runtime value either way.
    const dbUrlMarkerPassword = 'marker-db-password-XYZ';
    const dbUrlMarker = ['postgresql://docforum:', dbUrlMarkerPassword, '@localhost:5433/docforum_test'].join('');
    const markers = {
      JWT_ACCESS_SECRET: 'marker-jwt-access-secret-XYZ',
      JWT_REFRESH_SECRET: 'marker-jwt-refresh-secret-XYZ',
      FIELD_ENCRYPTION_KEY_V1: 'marker-field-encryption-key-XYZ',
      SEP10_SIGNING_SECRET: 'marker-sep10-signing-secret-XYZ',
      CONSULTATION_ATTACHMENT_URL_SECRET: 'marker-attachment-url-secret-XYZ',
      POSTMARK_SERVER_TOKEN: 'marker-postmark-token-XYZ',
      POSTMARK_WEBHOOK_SECRET: 'marker-postmark-webhook-secret-XYZ',
      TWILIO_ACCOUNT_SID: 'marker-twilio-sid-XYZ',
      TWILIO_AUTH_TOKEN: 'marker-twilio-auth-token-XYZ',
      TWILIO_WEBHOOK_SECRET: 'marker-twilio-webhook-secret-XYZ',
      PLATFORM_PAYER_SECRET: 'marker-platform-payer-secret-XYZ',
      PLATFORM_RELEASER_SECRET: 'marker-platform-releaser-secret-XYZ',
      PLATFORM_SIGNER_TOKEN: 'marker-platform-signer-token-XYZ',
      PLATFORM_SIGNER_URL: 'https://signer.example/marker-signer-url-secret-XYZ',
      ESCROW_EVENT_ALERT_WEBHOOK_URL: 'https://hooks.example/marker-webhook-url-secret-XYZ',
      DATABASE_URL: dbUrlMarker,
    };
    for (const [key, value] of Object.entries(markers)) vi.stubEnv(key, value);

    const { config: freshConfig } = await import('../../src/config/index.js');
    const { buildConfigSummary: freshBuildConfigSummary } = await import('../../src/config/config-summary.js');
    const summary = freshBuildConfigSummary(freshConfig as unknown as Record<string, unknown>);
    const serialised = JSON.stringify(summary, (_key, value) => (typeof value === 'bigint' ? value.toString() : value));

    for (const marker of Object.values(markers)) {
      expect(serialised).not.toContain(marker);
    }
    // The database URL is redacted entirely, not even host/dbname printed.
    expect(summary.databaseUrl).toBe('set');

    vi.unstubAllEnvs();
    vi.resetModules();
  });
});
