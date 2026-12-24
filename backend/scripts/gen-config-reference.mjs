#!/usr/bin/env node
// Generates `docs/configuration.md` — one table per config section listing
// every environment variable it reads: default, inferred unit, whether
// production requires it, and a description (issue #538).
//
//   npm run docs:config-reference          rewrite the page
//   npm run docs:config-reference:check    fail if the page is stale
//
// Sources (documented here because the issue asks which one wins):
//   - Variable names, committed defaults and descriptions come from
//     `backend/.env.example` — the same file `check:env` (issue #344) keeps
//     in sync with what `src/` actually reads. A variable's description is
//     the contiguous `#`-comment block immediately above it; several
//     variables sharing one comment block (e.g. the LOGIN_THROTTLE_* group)
//     share that block's text. A variable with no preceding comment gets an
//     empty description.
//   - Section grouping (which of the ~40 `src/config/sections/*.ts` files a
//     variable belongs to) is a curated table below, built by reading each
//     section file — `.env.example` has no machine-readable section
//     structure, only prose headers. A variable not read by any of those 40
//     sections (read elsewhere in `src/`, e.g. field-encryption keys, the DB
//     pool/timeouts, the order-token HMAC secret) is listed under "Other".
//   - "Required in production": a variable is marked required when `src/`
//     calls `requireEnv('NAME')` for it (required in every environment —
//     the strict superset of production-required), or when a
//     `throw new Error(...)` whose message names the variable sits within a
//     few lines of a `NODE_ENV === 'production'` / `isProduction` check.
//     This is a textual heuristic over the source, not real control-flow
//     analysis — it can occasionally over- or under-tag an unusual pattern;
//     treat it as a starting point, not a guarantee.
//   - Unit is inferred from the variable name's suffix (`_SECONDS`, `_MS`,
//     `_MINUTES`, `_HOURS`, `_DAYS`, `_BYTES`, `_PORT`, `_URL`) — a naming
//     convention this codebase already follows consistently. No suffix
//     match prints `—`.
//   - A variable whose name looks secret-bearing (`*_SECRET`, `*_TOKEN`,
//     `*_SID`, `*_PASSWORD`, `*_KEY_V<n>`, `FIELD_ENCRYPTION_KEY*` — but
//     never `*_PUBLIC_KEY`) never shows its committed default, even when
//     that default is just a placeholder like `changeme`.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(backendDir, '..');
const ENV_EXAMPLE = path.join(backendDir, '.env.example');
const OUT = path.join(repoRoot, 'docs', 'configuration.md');

// --- Section grouping (curated — see header comment) -----------------------

const SECTIONS = [
  ['accessLog', 'Access log (src/config/sections/accessLog.ts)', ['ACCESS_LOG_RETENTION_DAYS']],
  ['accountPurge', 'Account purge (src/config/sections/accountPurge.ts)', ['ACCOUNT_PURGE_GRACE_HOURS', 'ACCOUNT_PURGE_INTERVAL_SECONDS']],
  ['adminInvites', 'Admin invites (src/config/sections/adminInvites.ts)', ['ADMIN_INVITE_TTL_HOURS', 'ADMIN_INVITE_ACCEPT_URL']],
  ['appointments', 'Appointments (src/config/sections/appointments.ts)', ['APPOINTMENT_CUTOFF_HOURS']],
  ['auth', 'Auth / email verification (src/config/sections/auth.ts)', ['EMAIL_VERIFICATION_TOKEN_TTL_MINUTES', 'EMAIL_VERIFICATION_RESEND_INTERVAL_SECONDS', 'EMAIL_VERIFICATION_LANDING_URL']],
  ['availability', 'Availability / slots (src/config/sections/availability.ts)', ['SLOT_MIN_DURATION_MINUTES', 'SLOT_MAX_DURATION_MINUTES', 'SLOT_MAX_HORIZON_DAYS', 'SLOTS_DEFAULT_RANGE_DAYS', 'SLOTS_MAX_RANGE_DAYS']],
  ['consultations', 'Consultations, attachments, follow-ups (src/config/sections/consultations.ts)', [
    'CONSULTATION_THREAD_CLOSE_AFTER_DAYS', 'CONSULTATION_AUTO_SIGN_OFF_HOURS', 'CONSULTATION_SIGN_OFF_SWEEP_INTERVAL_SECONDS',
    'CONSULTATION_FOLLOW_UP_WINDOW_DAYS', 'CONSULTATION_FOLLOW_UP_SWEEP_INTERVAL_SECONDS', 'CONSULTATION_ATTACHMENT_MAX_BYTES',
    'CONSULTATION_ATTACHMENT_MAX_PER_MESSAGE', 'CONSULTATION_ATTACHMENT_QUOTA_BYTES', 'CONSULTATION_ATTACHMENT_URL_TTL_SECONDS',
    'CONSULTATION_ATTACHMENT_URL_SECRET',
  ]],
  ['corsOrigins', 'CORS (src/config/sections/corsOrigins.ts)', ['CORS_ORIGINS', 'CORS_ORIGIN', 'CORS_PREFLIGHT_MAX_AGE_SECONDS']],
  ['expirySweeps', 'Expiry sweep batching (src/config/sections/expirySweeps.ts)', ['EXPIRY_SWEEP_BATCH_SIZE', 'EXPIRY_SWEEP_MAX_PER_RUN']],
  ['featureFlags', 'Feature flags (src/config/sections/featureFlags.ts)', ['FEATURE_FLAG_CACHE_TTL_SECONDS']],
  ['fileScanning', 'File scanning / ClamAV (src/config/sections/fileScanning.ts)', ['FILE_SCANNING_CLAMAV_ENABLED', 'FILE_SCANNING_CLAMAV_HOST', 'FILE_SCANNING_CLAMAV_PORT', 'FILE_SCANNING_FAIL_OPEN']],
  ['idempotency', 'Idempotent retries (src/config/sections/idempotency.ts)', ['IDEMPOTENCY_RECORD_TTL_HOURS', 'IDEMPOTENCY_IN_PROGRESS_TIMEOUT_SECONDS', 'IDEMPOTENCY_MAX_CACHED_BODY_BYTES']],
  ['jobs', 'Job intervals (src/config/sections/jobs.ts)', ['RETENTION_PRUNE_INTERVAL_SECONDS', 'LOGIN_THROTTLE_PRUNE_INTERVAL_SECONDS', 'LAB_ORDER_EXPIRY_SWEEP_INTERVAL_SECONDS']],
  ['jwt', 'JWT signing (src/config/sections/jwt.ts)', ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'JWT_ACCESS_KID', 'JWT_ACCESS_SECRET_PREVIOUS', 'JWT_ACCESS_KID_PREVIOUS', 'JWT_REFRESH_KID', 'JWT_REFRESH_SECRET_PREVIOUS', 'JWT_REFRESH_KID_PREVIOUS']],
  ['labOrders', 'Lab order TTLs (src/config/sections/labOrders.ts)', ['LAB_ORDER_ROUTINE_TTL_DAYS', 'LAB_ORDER_URGENT_TTL_DAYS']],
  ['labResults', 'Lab results (src/config/sections/labResults.ts)', ['LAB_RESULT_MAX_BYTES', 'LAB_RESULT_ESCALATION_HOURS', 'LAB_RESULT_ESCALATION_SWEEP_SECONDS']],
  ['log', 'Logging (src/config/sections/log.ts)', ['LOG_LEVEL', 'LOG_SLOW_REQUEST_MS']],
  ['loginThrottle', 'Login throttle (src/config/sections/loginThrottle.ts)', ['LOGIN_THROTTLE_WINDOW_SECONDS', 'LOGIN_THROTTLE_BACKOFF_AFTER', 'LOGIN_THROTTLE_BACKOFF_BASE_SECONDS', 'LOGIN_THROTTLE_BACKOFF_MAX_SECONDS', 'LOGIN_THROTTLE_LOCK_AFTER', 'LOGIN_THROTTLE_LOCK_SECONDS', 'LOGIN_THROTTLE_PRUNE_AFTER_SECONDS']],
  ['notificationFanout', 'Notification fan-out (src/config/sections/notificationFanout.ts)', ['NOTIFICATION_FANOUT_DRIVER', 'NOTIFICATION_FANOUT_RECONNECT_MIN_MS', 'NOTIFICATION_FANOUT_RECONNECT_MAX_MS']],
  ['notifications', 'Notifications: email / SMS (src/config/sections/notifications.ts)', ['EMAIL_ENABLED', 'EMAIL_FROM', 'POSTMARK_SERVER_TOKEN', 'POSTMARK_WEBHOOK_SECRET', 'SMS_ENABLED', 'SMS_DAILY_CAP', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'TWILIO_WEBHOOK_SECRET']],
  ['objectStorage', 'Object storage (src/config/sections/objectStorage.ts)', ['OBJECT_STORAGE_DRIVER', 'OBJECT_STORAGE_BUCKET', 'OBJECT_STORAGE_REGION', 'OBJECT_STORAGE_ENDPOINT', 'OBJECT_STORAGE_FORCE_PATH_STYLE']],
  ['openapi', 'OpenAPI exposure (src/config/sections/openapi.ts)', ['EXPOSE_OPENAPI']],
  ['orders', 'Orders (src/config/sections/orders.ts)', ['ORDER_CONFIRMATION_WINDOW_HOURS', 'ORDER_EXPIRY_INTERVAL_SECONDS', 'FULFILLMENT_PROOF_MAX_BYTES']],
  ['outbox', 'Transactional outbox monitoring (src/config/sections/outbox.ts)', ['OUTBOX_PENDING_BACKLOG_MINUTES']],
  ['passwordReset', 'Password reset (src/config/sections/passwordReset.ts)', ['PASSWORD_RESET_TOKEN_TTL_MINUTES', 'PASSWORD_RESET_REQUESTS_PER_EMAIL_PER_HOUR', 'PASSWORD_RESET_REQUESTS_PER_IP_PER_HOUR']],
  ['patientExport', 'Patient data export (src/config/sections/patientExport.ts)', ['PATIENT_EXPORT_TTL_HOURS', 'PATIENT_EXPORT_PAGE_SIZE', 'PATIENT_EXPORT_CHUNK_BYTES', 'PATIENT_EXPORT_WORKER_INTERVAL_SECONDS', 'PATIENT_EXPORT_CLEANUP_INTERVAL_SECONDS', 'PATIENT_EXPORT_STALE_AFTER_SECONDS', 'PATIENT_EXPORT_MAX_ATTEMPTS']],
  ['patients', 'Guardians / dependents (src/config/sections/patients.ts)', ['AGE_OF_MAJORITY_YEARS']],
  ['payments', 'Payments / escrow (src/config/sections/payments.ts, src/config/payments.ts)', [
    'PLATFORM_PAYER_SECRET', 'PLATFORM_RELEASER_SECRET', 'PLATFORM_SIGNER_MODE', 'PLATFORM_PAYER_PUBLIC_KEY', 'PLATFORM_RELEASER_PUBLIC_KEY',
    'PLATFORM_SIGNER_URL', 'PLATFORM_SIGNER_TOKEN', 'PLATFORM_SIGNER_TIMEOUT_MS', 'ESCROW_NETWORK_PASSPHRASE', 'ESCROW_RPC_URL',
    'SOROBAN_RPC_URL', 'ESCROW_CONTRACTS', 'ESCROW_EVENT_START_LEDGER', 'ESCROW_EVENT_POLL_INTERVAL_SECONDS', 'ESCROW_EVENT_ALERT_WEBHOOK_URL',
    'ESCROW_CONTRACT_ID', 'ESCROW_HEALTHCHECK_ID', 'ESCROW_LEGACY_CONTRACT_IDS', 'ESCROW_TOKEN_ID', 'ESCROW_ASSET_ALLOWLIST', 'ALLOW_MAINNET',
    'PAYMENT_ASSETS', 'HORIZON_URL', 'PAYMENT_PREPARE_TTL_SECONDS', 'PAYMENT_ORDER_EXPIRY_HOURS', 'PAYMENT_REFUND_GRACE_HOURS',
    'PAYMENT_PREPARE_EXPIRY_SWEEP_INTERVAL_SECONDS', 'ESCROW_FUNDING_STALE_AFTER_SECONDS', 'PAYOUT_PRIVACY_MODE', 'PAYOUT_PRIVACY_POOL_ADDRESS',
    'WALLET_LINK_UNVERIFIED_FUNDING_CUTOFF',
  ]],
  ['rateLimit', 'Rate limiting (src/config/sections/rateLimit.ts)', ['RATE_LIMIT_WINDOW_SECONDS', 'RATE_LIMIT_MAX_REQUESTS']],
  ['referrals', 'Referrals (src/config/sections/referrals.ts)', ['REFERRAL_PENDING_TTL_DAYS', 'REFERRAL_EXPIRY_SWEEP_INTERVAL_SECONDS', 'REFERRAL_EXPIRY_REMINDER_DAYS', 'REFERRAL_PENDING_STALE_DAYS']],
  ['sep10', 'SEP-10 wallet authentication (src/config/sections/sep10.ts)', ['SEP10_SIGNING_SECRET', 'SEP10_HOME_DOMAIN', 'SEP10_WEB_AUTH_DOMAIN', 'SEP10_NETWORK_PASSPHRASE', 'SEP10_HORIZON_URL', 'SEP10_CHALLENGE_TIMEOUT_SECONDS']],
  ['server', 'Server / HTTP (src/config/sections/server.ts)', ['COMPRESSION_ENABLED', 'COMPRESSION_THRESHOLD_BYTES', 'HTTP_KEEP_ALIVE_TIMEOUT_MS', 'HTTP_HEADERS_TIMEOUT_MS', 'HTTP_REQUEST_TIMEOUT_MS', 'HTTP_REQUEST_DEADLINE_MS', 'SHUTDOWN_READINESS_GRACE_MS', 'PORT', 'DATABASE_URL', 'PUBLIC_API_BASE_URL', 'APP_BASE_URL']],
  ['sessions', 'Sessions (src/config/sections/sessions.ts)', ['MAX_ACTIVE_SESSIONS_PER_USER']],
  ['specialtiesSymptomsCache', 'Specialties/symptoms cache (src/config/sections/specialtiesSymptomsCache.ts)', ['SPECIALTIES_SYMPTOMS_CACHE_MAX_AGE_SECONDS']],
  ['tokenPrune', 'Auth-artifact retention prune (src/config/sections/tokenPrune.ts)', ['AUTH_TOKEN_PRUNE_GRACE_HOURS', 'AUTH_TOKEN_PRUNE_BATCH_SIZE', 'AUTH_TOKEN_PRUNE_MAX_BATCHES_PER_RUN', 'AUTH_TOKEN_PRUNE_INTERVAL_SECONDS']],
  ['trustProxy', 'Trust proxy (src/config/sections/trustProxy.ts)', ['TRUST_PROXY']],
  ['twoFactor', 'Two-factor authentication (src/config/sections/twoFactor.ts)', ['TOTP_ISSUER', 'TOTP_REQUIRE_FOR_ADMIN', 'TOTP_MFA_TOKEN_TTL_MINUTES']],
  ['walletLink', 'Facility wallet-link cooldown (src/config/sections/walletLink.ts)', ['WALLET_LINK_COOLDOWN_HOURS']],
  ['other', 'Other (read outside src/config/sections/)', [
    'FIELD_ENCRYPTION_ACTIVE_VERSION', 'FIELD_ENCRYPTION_KEY_V1', 'ORDER_TOKEN_SECRET', 'JWT_SECRET',
    'DB_POOL_MAX', 'DB_CONNECTION_TIMEOUT_MS', 'DB_STATEMENT_TIMEOUT_MS', 'REFERRAL_MAX_HOPS',
    'PLATFORM_FEE_SPONSOR_PUBLIC_KEY', 'FEE_SPONSOR_PER_PATIENT_LIMIT', 'FEE_SPONSOR_GLOBAL_LIMIT',
    'RLS_TEST_BYPASS',
  ]],
];

// --- .env.example parsing ---------------------------------------------------

const VAR_LINE = /^\s*#?\s*([A-Z][A-Z0-9_]*)=(.*)$/;

function parseEnvExample(text) {
  const vars = new Map();
  let pendingComment = [];
  let lastWasVar = false;
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trimEnd();
    if (line.trim() === '') {
      // A blank line ends the current group: a variable after it with no
      // comment of its own is undocumented, not a continuation of whatever
      // group preceded the blank line.
      if (lastWasVar) pendingComment = [];
      continue;
    }
    const varMatch = VAR_LINE.exec(line);
    if (varMatch) {
      const [, name, rawDefault] = varMatch;
      if (!vars.has(name)) {
        vars.set(name, {
          default: rawDefault.trim(),
          commented: /^\s*#/.test(line),
          description: pendingComment.join(' ').replace(/\s+/g, ' ').trim(),
        });
      }
      lastWasVar = true;
      continue;
    }
    if (/^\s*#/.test(line)) {
      const commentText = line.replace(/^\s*#\s?/, '');
      if (lastWasVar) pendingComment = [commentText];
      else pendingComment.push(commentText);
      lastWasVar = false;
    }
  }
  return vars;
}

// --- Production-required heuristic (see header comment) --------------------

function walkTsFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!['node_modules', 'dist', 'coverage', 'generated'].includes(entry.name)) walkTsFiles(full, out);
    } else if (/\.(c|m)?(t|j)s$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

// Built via a template literal (`` `JWT_${prefix}_SECRET` ``) in jwt.ts, so
// the static regex below — like check-env-parity.mjs's own detector — can't
// see it. Always required (requireEnv, every environment); hand-documented.
const MANUAL_REQUIRED_OVERRIDES = new Set(['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']);

function findProductionRequiredVars(srcDir, knownNames) {
  const required = new Set(MANUAL_REQUIRED_OVERRIDES);
  for (const file of walkTsFiles(srcDir)) {
    const content = readFileSync(file, 'utf8');
    for (const m of content.matchAll(/requireEnv\(\s*['"]([A-Z][A-Z0-9_]*)['"]\s*\)/g)) {
      if (knownNames.has(m[1])) required.add(m[1]);
    }
    if (!/NODE_ENV\s*===\s*['"]production['"]|isProduction/.test(content)) continue;
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (!/throw new Error\(/.test(lines[i])) continue;
      // Production-gated only when the throw's own line names production
      // (e.g. "...must use HTTPS in production.") or the nearest preceding
      // non-blank line opens an `if` on isProduction / NODE_ENV ===
      // 'production' — not a wider window, which would also catch an
      // unrelated throw that merely sits a few lines below one that is.
      let precedingGuard = '';
      for (let j = i - 1; j >= 0 && j >= i - 4; j--) {
        if (lines[j].trim() === '') continue;
        precedingGuard = lines[j];
        break;
      }
      const isGuarded =
        /production/i.test(lines[i]) ||
        (/\bif\s*\(/.test(precedingGuard) && /NODE_ENV\s*===\s*['"]production['"]|isProduction/.test(precedingGuard));
      if (!isGuarded) continue;
      for (const nameMatch of lines[i].matchAll(/[A-Z][A-Z0-9_]{2,}/g)) {
        if (knownNames.has(nameMatch[0])) required.add(nameMatch[0]);
      }
    }
  }
  return required;
}

// --- Unit / secret-name heuristics ------------------------------------------

function inferUnit(name) {
  if (/_SECONDS$/.test(name)) return 'seconds';
  if (/_MS$/.test(name)) return 'ms';
  if (/_MINUTES$/.test(name)) return 'minutes';
  if (/_HOURS$/.test(name)) return 'hours';
  if (/_DAYS$/.test(name)) return 'days';
  if (/_BYTES$/.test(name)) return 'bytes';
  if (/_PORT$/.test(name)) return 'port';
  if (/_URL$/.test(name)) return 'url';
  return '—';
}

function isSecretVarName(name) {
  if (/PUBLIC_KEY/.test(name)) return false;
  if (/^FIELD_ENCRYPTION_KEY/.test(name)) return true;
  // End-anchored on purpose: several non-secret TTL settings legitimately
  // contain "TOKEN" as a concept noun (EMAIL_VERIFICATION_TOKEN_TTL_MINUTES,
  // PASSWORD_RESET_TOKEN_TTL_MINUTES) without being a secret value
  // themselves — only a name actually ending in one of these is the secret.
  return /_SECRET$|_SECRET_PREVIOUS$|_TOKEN$|_SID$|_PASSWORD$|_KEY_V\d+$/.test(name);
}

// --- Rendering ---------------------------------------------------------------

const cell = (value) => String(value).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\n/g, ' ');

// Independent of whether the *variable name* looks secret (ESCROW_TOKEN_ID,
// PAYMENT_ASSETS — this repo's own public testnet contract ids and issuer
// key, never a secret), some committed defaults embed a long opaque
// base64/base32/hex-ish token. A page that exists to document shape and
// defaults has no reason to reproduce the literal value, and a secret
// scanner (gitleaks, issue #526 PR CI) cannot tell a public Stellar
// contract/account id apart from real key material at a glance — so this
// redacts the token itself, not the variable, keeping any surrounding JSON
// shape intact.
function redactOpaqueTokens(value) {
  return value.replace(/\b[A-Za-z0-9+/=]{40,}\b/g, (token) => `<${token.length}-char value — see .env.example>`);
}

function renderTable(names, envVars, requiredSet) {
  const lines = ['| Variable | Default | Unit | Required in production | Description |', '|---|---|---|---|---|'];
  for (const name of names) {
    const info = envVars.get(name) ?? { default: '', description: '', commented: true };
    const secret = isSecretVarName(name);
    const defaultCell = secret
      ? (info.default ? '*(secret — see `.env.example`)*' : '*(unset — secret)*')
      : info.default
        ? `\`${redactOpaqueTokens(info.default)}\``
        : info.commented
          ? '*(unset)*'
          : '*(empty)*';
    const required = requiredSet.has(name) ? 'Yes' : '';
    const description = info.description || '—';
    lines.push(`| \`${name}\` | ${cell(defaultCell)} | ${inferUnit(name)} | ${required} | ${cell(description)} |`);
  }
  return lines.join('\n');
}

export function renderConfigReference() {
  const envText = readFileSync(ENV_EXAMPLE, 'utf8');
  const envVars = parseEnvExample(envText);
  const knownNames = new Set(envVars.keys());
  const requiredSet = findProductionRequiredVars(path.join(backendDir, 'src'), knownNames);

  const mapped = new Set(SECTIONS.flatMap(([, , names]) => names));
  const unmapped = [...knownNames].filter((name) => !mapped.has(name)).sort();

  const lines = [
    '# Configuration reference',
    '',
    'Generated by `backend/scripts/gen-config-reference.mjs` (issue #538) — do',
    'not hand-edit. Run `npm run docs:config-reference` in `backend/` to',
    'regenerate after changing `.env.example` or a `src/config/sections/*.ts`',
    'file, and commit the result; `npm run docs:config-reference:check` (CI)',
    'fails the build when this page is stale.',
    '',
    'Source: variable names, defaults and descriptions come from',
    '`backend/.env.example` (kept in sync with what `src/` reads by',
    '`npm run check:env`, issue #344); section grouping is a curated map in',
    'the generator script, since `.env.example` has no machine-readable',
    'section structure. "Required in production" is a textual heuristic (see',
    'the generator script\'s header comment) — a starting point, not a',
    'guarantee. No secret value is ever printed, even a committed placeholder',
    'like `changeme`: a secret-looking variable name shows `(secret — see',
    '.env.example)` instead of its default. A default shown in words (e.g.',
    '"local dev vs. production") is computed at runtime from `NODE_ENV`, not',
    'evaluated here.',
    '',
  ];
  for (const [, title, names] of SECTIONS) {
    if (names.length === 0) continue;
    lines.push(`## ${title}`, '', renderTable(names, envVars, requiredSet), '');
  }
  if (unmapped.length > 0) {
    lines.push('## Unmapped', '', 'Documented in `.env.example` but not yet assigned to a section above:', '', renderTable(unmapped, envVars, requiredSet), '');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

const rendered = renderConfigReference();

if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(OUT, 'utf8');
  } catch {
    current = '';
  }
  if (current !== rendered) {
    console.error('docs/configuration.md is out of date. Run `npm run docs:config-reference` in backend/ and commit the result.');
    process.exit(1);
  }
  console.log('docs/configuration.md matches .env.example and the config sections.');
} else {
  writeFileSync(OUT, rendered);
  console.log(`Wrote ${OUT}.`);
}
