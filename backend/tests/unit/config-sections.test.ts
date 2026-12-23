import { describe, expect, it } from 'vitest';
import { config } from '../../src/config';

// The keys `config` had when it was one object literal in config/index.ts.
// Each now comes from a file in src/config/sections/; add a key here when
// you add a section.
const KEYS = [
  'accessLog', 'accountPurge', 'adminInvites', 'appBaseUrl', 'appointments', 'auth', 'availability', 'compression', 'consultations', 'cookie', 'corsOrigins', 'corsPreflightMaxAgeSeconds',
  'databaseUrl', 'expirySweeps', 'featureFlags', 'fileScanning', 'http', 'idempotency', 'jobs', 'jwt', 'labOrders', 'labResults', 'log', 'loginThrottle', 'notificationFanout', 'notificationRetention',
  'notifications', 'objectStorage', 'orders', 'outbox', 'passwordReset', 'patientExport', 'patients', 'payments', 'port', 'publicApiBaseUrl', 'rateLimit',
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
