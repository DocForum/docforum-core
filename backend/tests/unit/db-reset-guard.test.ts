// Issue #544: `npm run db:reset` must refuse anything but a local development
// database before Prisma can drop it.
import { describe, expect, it } from 'vitest';
import { assertLocalResetTarget, resetTargetGuardError } from '../../scripts/db-reset.js';

const LOCAL_URLS = [
  'postgresql://docforum:docforum@localhost:5432/docforum_dev',
  'postgresql://docforum:docforum@127.0.0.1:5432/docforum_dev',
  'postgresql://docforum:docforum@postgres:5432/docforum_dev',
];

describe('db:reset guard (issue #544)', () => {
  it.each(LOCAL_URLS)('allows local target %s', (url) => {
    expect(resetTargetGuardError({ DATABASE_URL: url, NODE_ENV: 'development' })).toBeNull();
    expect(() => assertLocalResetTarget({ DATABASE_URL: url, NODE_ENV: 'development' })).not.toThrow();
  });

  it.each([
    'postgresql://docforum:docforum@localhost.example.com:5432/docforum_dev',
    'postgresql://docforum:docforum@127.0.0.1.evil.test:5432/docforum_dev',
    'postgresql://docforum:docforum@postgres.example.com:5432/docforum_dev',
    'postgresql://docforum:docforum@db.example.com:5432/docforum_dev',
  ])('refuses non-local host %s', (url) => {
    expect(resetTargetGuardError({ DATABASE_URL: url })).toMatch(/not local/);
    expect(() => assertLocalResetTarget({ DATABASE_URL: url })).toThrow(/not local/);
  });

  it('never resets when NODE_ENV is production, even on localhost', () => {
    expect(
      resetTargetGuardError({ DATABASE_URL: LOCAL_URLS[0], NODE_ENV: 'production' }),
    ).toMatch(/production/);
  });

  it('refuses a missing, malformed or non-PostgreSQL DATABASE_URL', () => {
    expect(resetTargetGuardError({ NODE_ENV: 'test' })).toMatch(/DATABASE_URL is not set/);
    expect(resetTargetGuardError({ DATABASE_URL: 'not a url' })).toMatch(/not a valid URL/);
    expect(resetTargetGuardError({ DATABASE_URL: 'http://localhost:5432/docforum_dev' })).toMatch(/PostgreSQL/);
  });
});
