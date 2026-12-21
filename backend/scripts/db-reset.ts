// Guarded local database reset (issue #544).
//
//   npm run db:reset
//
// Drops and recreates the database named by DATABASE_URL, applies every
// Prisma migration and runs the synthetic seed. `prisma migrate reset` drops
// whatever database the URL names, so this refuses unless the URL host is
// local (localhost, 127.0.0.1 or the Compose `postgres` service) and
// NODE_ENV is not `production`.
import { spawnSync } from 'node:child_process';
import path from 'node:path';

export const LOCAL_DATABASE_HOSTS = ['localhost', '127.0.0.1', 'postgres'] as const;

/** Returns a refusal message, or null when this target is safe to reset. */
export function resetTargetGuardError(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.NODE_ENV === 'production') {
    return 'refusing to reset: NODE_ENV is production.';
  }
  if (!env.DATABASE_URL) {
    return 'refusing to reset: DATABASE_URL is not set.';
  }
  let url: URL;
  try {
    url = new URL(env.DATABASE_URL);
  } catch {
    return 'refusing to reset: DATABASE_URL is not a valid URL.';
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    return 'refusing to reset: DATABASE_URL must be a PostgreSQL URL.';
  }
  // `new URL` lowercases and normalises the host, so `localhost.example.com`
  // is not accepted by an exact match and neither is `127.0.0.1.evil.test`.
  const host = url.hostname.toLowerCase();
  if (!(LOCAL_DATABASE_HOSTS as readonly string[]).includes(host)) {
    return `refusing to reset: database host "${host}" is not local (allowed: ${LOCAL_DATABASE_HOSTS.join(', ')}).`;
  }
  return null;
}

/** Throws when the target is not a safe local development database. */
export function assertLocalResetTarget(env: NodeJS.ProcessEnv = process.env): void {
  const error = resetTargetGuardError(env);
  if (error) throw new Error(error);
}

function run(command: string, args: string[], cwd: string): void {
  const result = spawnSync(command, args, { cwd, env: process.env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with status ${result.status ?? 'unknown'}.`);
  }
}

function main(): void {
  try {
    assertLocalResetTarget();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }
  const backendRoot = path.resolve(__dirname, '..');
  // `prisma migrate reset` drops and recreates the database and applies every
  // migration; --skip-seed leaves seeding to `npm run db:seed`, which prints
  // the synthetic demo logins at the end.
  run('npx', ['prisma', 'migrate', 'reset', '--force', '--skip-seed'], backendRoot);
  run('npm', ['run', 'db:seed'], backendRoot);
}

if (require.main === module) main();
