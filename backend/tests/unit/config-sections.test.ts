import { describe, expect, it, vi } from 'vitest';
import { config } from '../../src/config';

// The keys `config` had when it was one object literal in config/index.ts.
// Each now comes from a file in src/config/sections/; add a key here when
// you add a section.
const KEYS = [
  'accessLog', 'accountPurge', 'adminInvites', 'appBaseUrl', 'appointments', 'auth', 'availability', 'compression', 'consultations', 'cookie', 'corsOrigins', 'corsPreflightMaxAgeSeconds',
  'databaseUrl', 'expirySweeps', 'featureFlags', 'fileScanning', 'http', 'idempotency', 'jobs', 'jwt', 'labOrders', 'labResults', 'log', 'loginThrottle', 'notificationFanout', 'notificationRetention',
  'notifications', 'objectStorage', 'openapi', 'orders', 'outbox', 'passwordReset', 'patientExport', 'patients', 'payments', 'port', 'publicApiBaseUrl', 'rateLimit',
  'referrals', 'securityHeaders', 'sep10', 'sessions', 'shutdownReadinessGraceMs', 'specialtiesSymptomsCacheMaxAgeSeconds', 'tokenPrune', 'trustProxy', 'twoFactor', 'walletLink',
];

describe('config sections', () => {
  it('exposes every config key, and nothing else', () => {
    expect(Object.keys(config).sort()).toEqual([...KEYS].sort());
  });

  it('keeps defaults that depend on the environment', () => {
    expect(config.port).toBe(Number(process.env.PORT ?? 4000));
    expect(config.jwt.accessTtl).toBe('15m');
    expect(config.cookie.path).toBe('/');
    expect(config.objectStorage.driver).toBe('memory');
  });
});

describe('config.openapi', () => {
  it('defaults expose to true outside production', async () => {
    const original = process.env.NODE_ENV;
    try {
      for (const [env, expected] of [['production', false], ['development', true], ['test', true]] as const) {
        process.env.NODE_ENV = env;
        vi.resetModules();
        const { openapi } = await import('../../src/config/sections/openapi.js');
        expect(openapi.expose).toBe(expected);
      }
    } finally {
      process.env.NODE_ENV = original;
      vi.resetModules();
    }
  });

  it('honours EXPOSE_OPENAPI when set', async () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const originalExpose = process.env.EXPOSE_OPENAPI;
    try {
      process.env.NODE_ENV = 'production';
      process.env.EXPOSE_OPENAPI = 'true';
      vi.resetModules();
      const { openapi } = await import('../../src/config/sections/openapi.js');
      expect(openapi.expose).toBe(true);

      process.env.EXPOSE_OPENAPI = 'false';
      vi.resetModules();
      const { openapi: openapi2 } = await import('../../src/config/sections/openapi.js');
      expect(openapi2.expose).toBe(false);
    } finally {
      process.env.NODE_ENV = originalNodeEnv;
      if (originalExpose === undefined) delete process.env.EXPOSE_OPENAPI;
      else process.env.EXPOSE_OPENAPI = originalExpose;
      vi.resetModules();
    }
  });
});
