import { afterEach, describe, expect, it, vi } from 'vitest';
import { config } from '../../src/config';
import { positiveInteger } from '../../src/config/helpers';

// The keys `config` had when it was one object literal in config/index.ts.
// Each now comes from a file in src/config/sections/; add a key here when
// you add a section.
const KEYS = [
  'accessLog', 'accountPurge', 'adminInvites', 'appBaseUrl', 'appointments', 'auth', 'availability', 'consultations', 'cookie', 'corsOrigins',
  'databaseUrl', 'expirySweeps', 'featureFlags', 'fileScanning', 'http', 'idempotency', 'jwt', 'labOrders', 'labResults', 'log', 'loginThrottle', 'notificationFanout',
  'notifications', 'objectStorage', 'orders', 'passwordReset', 'patientExport', 'patients', 'payments', 'port', 'publicApiBaseUrl', 'rateLimit',
  'referrals', 'securityHeaders', 'sep10', 'sessions', 'shutdownReadinessGraceMs', 'tokenPrune', 'trustProxy', 'twoFactor', 'walletLink',
];

describe('config sections', () => {
  const originalNoShowThreshold = process.env.REFERRAL_NO_SHOW_EXPIRY_THRESHOLD;

  afterEach(() => {
    if (originalNoShowThreshold === undefined) {
      delete process.env.REFERRAL_NO_SHOW_EXPIRY_THRESHOLD;
    } else {
      process.env.REFERRAL_NO_SHOW_EXPIRY_THRESHOLD = originalNoShowThreshold;
    }
    vi.resetModules();
  });

  it('exposes every config key, and nothing else', () => {
    expect(Object.keys(config).sort()).toEqual([...KEYS].sort());
  });

  it('keeps defaults that depend on the environment', () => {
    expect(config.port).toBe(Number(process.env.PORT ?? 4000));
    expect(config.jwt.accessTtl).toBe('15m');
    expect(config.cookie.path).toBe('/');
    expect(config.objectStorage.driver).toBe('memory');
    expect(config.referrals.noShowExpiryThreshold).toBe(2);
  });

  it('parses positive integers and falls back on non-positive or non-integer values', () => {
    expect(positiveInteger(undefined, 2)).toBe(2);
    expect(positiveInteger('', 2)).toBe(2);
    expect(positiveInteger('0', 2)).toBe(2);
    expect(positiveInteger('-1', 2)).toBe(2);
    expect(positiveInteger('1.5', 2)).toBe(2);
    expect(positiveInteger('abc', 2)).toBe(2);
    expect(positiveInteger('1', 2)).toBe(1);
    expect(positiveInteger('3', 2)).toBe(3);
  });

  it.each([
    [undefined, 2],
    ['1', 1],
    ['2', 2],
    ['3', 3],
    ['0', 2],
    ['-2', 2],
    ['2.5', 2],
    ['nope', 2],
  ])('reads REFERRAL_NO_SHOW_EXPIRY_THRESHOLD=%s as %i', async (envValue, expected) => {
    if (envValue === undefined) {
      delete process.env.REFERRAL_NO_SHOW_EXPIRY_THRESHOLD;
    } else {
      process.env.REFERRAL_NO_SHOW_EXPIRY_THRESHOLD = envValue;
    }
    vi.resetModules();
    const { referrals } = await import('../../src/config/sections/referrals.js');
    expect(referrals.noShowExpiryThreshold).toBe(expected);
  });
});
