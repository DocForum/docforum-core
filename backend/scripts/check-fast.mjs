#!/usr/bin/env node
// Issue #485: one entry point for the fast, offline CI gates, run in CI's
// order, stopping at the first failure and naming it. Node child_process
// (not && chains) so this behaves the same on macOS, Linux and Windows
// shells.
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const backendDir = dirname(dirname(fileURLToPath(import.meta.url)));
const rootDir = dirname(backendDir);

// Mirrors .github/workflows/ci.yml's `backend` job, in order, up to (not
// including) `npm run test`. Left out, and why:
//   - `npm run audit:prod` — hits the npm registry advisory database.
//   - `npm run test`, `npm run test:integration`, `npm run test:coverage` —
//     slow; run them explicitly when you want them.
//   - `npm run build` — not one of CI's pre-test gates.
// CI-only dummy values (never real secrets) so Prisma client generation and
// the access-matrix check — which only load config, never open a connection
// — can run without a real database or .env.
const ciOnlyEnv = {
  ...process.env,
  DATABASE_URL: process.env.DATABASE_URL ?? 'postgresql://ci:ci@localhost:5432/ci_never_connected',
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET ?? 'ci-staleness-check-only',
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET ?? 'ci-staleness-check-only',
};

const gates = [
  { name: 'No tracked backup files', cwd: rootDir, cmd: 'node', args: ['scripts/check-no-backup-files.mjs'] },
  { name: 'ADR numbering (unique and indexed)', cwd: rootDir, cmd: 'node', args: ['scripts/check-adr-numbering.mjs'] },
  { name: 'ARCHITECTURE section numbering (unique)', cwd: rootDir, cmd: 'node', args: ['scripts/check-section-numbering.mjs'] },
  { name: 'Generate Prisma client', cwd: backendDir, cmd: 'npm', args: ['run', 'prisma:generate'], env: ciOnlyEnv },
  { name: 'Check message catalogue keys', cwd: backendDir, cmd: 'npm', args: ['run', 'i18n:check'] },
  { name: 'Error codes and catalogue', cwd: backendDir, cmd: 'npm', args: ['run', 'errors:check'] },
  { name: 'Check notification templates for PHI', cwd: backendDir, cmd: 'npm', args: ['run', 'notifications:check'] },
  { name: 'Check .env.example documents every env var', cwd: backendDir, cmd: 'npm', args: ['run', 'check:env'] },
  { name: 'Config reference is up to date', cwd: backendDir, cmd: 'npm', args: ['run', 'docs:config-reference:check'] },
  { name: 'Regenerate OpenAPI contract', cwd: backendDir, cmd: 'npm', args: ['run', 'openapi:generate'] },
  {
    name: 'Check OpenAPI contract is committed',
    cwd: rootDir,
    cmd: 'git',
    args: ['diff', '--exit-code', '--', 'backend/openapi.json'],
  },
  {
    name: 'Access matrix is up to date',
    cwd: backendDir,
    cmd: 'npm',
    args: ['run', 'docs:access-matrix:check'],
    env: ciOnlyEnv,
  },
  { name: 'Typecheck', cwd: backendDir, cmd: 'npm', args: ['run', 'typecheck'] },
  { name: 'Lint', cwd: backendDir, cmd: 'npm', args: ['run', 'lint'] },
  {
    name: 'Migrations reproduce the schema (no drift)',
    cwd: rootDir,
    cmd: 'node',
    args: ['scripts/check-migration-drift.mjs'],
    note: 'Self-contained (embedded Postgres) — no database connection needed, but it is the slowest gate here.',
  },
  { name: 'Prisma validate', cwd: backendDir, cmd: 'npm', args: ['run', 'prisma:validate'] },
  { name: 'Prisma format check', cwd: backendDir, cmd: 'npm', args: ['run', 'prisma:format:check'] },
  { name: 'Check module boundaries', cwd: rootDir, cmd: 'node', args: ['scripts/check-module-boundaries.mjs'] },
];

console.log('Running the fast, offline CI gates (see backend/scripts/check-fast.mjs for what is excluded).\n');

for (const gate of gates) {
  console.log(`-> ${gate.name}${gate.note ? ` (${gate.note})` : ''}`);
  const result = spawnSync(gate.cmd, gate.args, {
    cwd: gate.cwd,
    env: gate.env ?? process.env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    console.error(`\nFAILED: ${gate.name}`);
    process.exit(result.status ?? 1);
  }
}

console.log('\nAll fast gates passed. Still run npm run test, npm run test:integration and npm run audit:prod before opening a PR.');
