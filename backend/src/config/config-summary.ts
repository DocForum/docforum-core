// Redacted summary of the effective configuration, logged once at startup
// (Phase 9, issue #540). `config` (src/config/index.ts) assembles ~40
// section files from the environment but nothing ever printed it, so
// diagnosing "why is this deployment behaving differently" meant reading
// every section file or grepping the environment by hand.
//
// Redaction is ALLOWLIST-driven, not denylist-driven: a value is printed
// as-is only when its dot path is listed in `PRINTABLE_PATHS` below.
// Anything not listed — including every field added after this file was
// written — is reported as `"set"` / `"unset"` instead of its value. A
// denylist would print a brand-new secret by default until someone
// remembered to blacklist it; this fails the other way: a brand-new field
// is hidden by default until someone deliberately allowlists it.
//
// `databaseUrl` is a deliberate omission (it carries the DB password), as
// is anything carrying a provider token, signer secret, webhook secret or
// secret-bearing URL — see the comment above `PRINTABLE_PATHS`.

/** Dot paths into `config` that are safe to print verbatim. Every other
 * leaf is redacted to `"set"`/`"unset"`. Grouped by section for review;
 * keep this list — not the section files — the single place that decides
 * what is "safe to print". */
const PRINTABLE_PATHS = new Set<string>([
  'accessLog.retentionDays',
  'accountPurge.graceHours',
  'accountPurge.intervalSeconds',
  'adminInvites.ttlHours',
  'adminInvites.acceptUrl',
  'appointments.cutoffHours',
  'auth.emailVerification.tokenTtlMinutes',
  'auth.emailVerification.resendIntervalSeconds',
  'auth.emailVerification.landingUrl',
  'availability.slotMinDurationMinutes',
  'availability.slotMaxDurationMinutes',
  'availability.slotMaxHorizonDays',
  'availability.slotsDefaultRangeDays',
  'availability.slotsMaxRangeDays',
  // consultations.attachmentUrlSecret is an HMAC signing key — not listed.
  'consultations.threadCloseAfterDays',
  'consultations.autoSignOffHours',
  'consultations.signOffSweepIntervalSeconds',
  'consultations.followUpWindowDays',
  'consultations.followUpExpirySweepIntervalSeconds',
  'consultations.attachmentMaxBytes',
  'consultations.attachmentMaxPerMessage',
  'consultations.attachmentQuotaBytes',
  'consultations.attachmentUrlTtlSeconds',
  'cookie.secure',
  'cookie.sameSite',
  'cookie.path',
  'corsPreflightMaxAgeSeconds',
  'corsOrigins',
  'expirySweeps.batchSize',
  'expirySweeps.maxPerRun',
  'featureFlags.cacheTtlSeconds',
  'fileScanning.clamavEnabled',
  'fileScanning.clamavHost',
  'fileScanning.clamavPort',
  'fileScanning.failOpen',
  'idempotency.recordTtlHours',
  'idempotency.inProgressTimeoutSeconds',
  'idempotency.maxCachedBodyBytes',
  'jobs.retentionPruneIntervalSeconds',
  'jobs.labOrderExpirySweepIntervalSeconds',
  // jwt.accessSecret / refreshSecret / accessKeys / refreshKeys are signing
  // keys — not listed; only the (non-secret) TTLs are.
  'jwt.accessTtl',
  'jwt.refreshTtl',
  'labOrders.routineTtlDays',
  'labOrders.urgentTtlDays',
  'labResults.maxBytes',
  'labResults.escalationHours',
  'labResults.escalationSweepSeconds',
  'log.level',
  'log.requestIdHeader',
  'log.slowRequestMs',
  'loginThrottle.windowSeconds',
  'loginThrottle.backoffAfterFailures',
  'loginThrottle.backoffBaseSeconds',
  'loginThrottle.backoffMaxSeconds',
  'loginThrottle.lockAfterFailures',
  'loginThrottle.lockSeconds',
  'loginThrottle.pruneAfterSeconds',
  'notificationFanout.driver',
  'notificationFanout.reconnectMinMs',
  'notificationFanout.reconnectMaxMs',
  // notifications.email.postmarkToken/webhookSecret and
  // notifications.sms.accountSid/authToken/from/webhookSecret are provider
  // credentials — not listed.
  'notifications.environment',
  'notifications.email.enabled',
  'notifications.email.from',
  'notifications.sms.enabled',
  'notifications.sms.dailyCap',
  'notifications.openapi.expose',
  'objectStorage.driver',
  'objectStorage.bucket',
  'objectStorage.region',
  'objectStorage.endpoint',
  'objectStorage.forcePathStyle',
  'orders.confirmationWindowHours',
  'orders.expiryIntervalSeconds',
  'orders.proofMaxBytes',
  'outbox.pendingBacklogMinutes',
  'passwordReset.tokenTtlMinutes',
  'passwordReset.requestsPerEmailPerHour',
  'passwordReset.requestsPerIpPerHour',
  'patientExport.ttlHours',
  'patientExport.pageSize',
  'patientExport.chunkBytes',
  'patientExport.workerIntervalSeconds',
  'patientExport.cleanupIntervalSeconds',
  'patientExport.staleAfterSeconds',
  'patientExport.maxAttempts',
  'patients.ageOfMajorityYears',
  // payments.platformPayerSecret/platformReleaserSecret/platformSignerToken/
  // platformSignerUrl and escrowEventAlertWebhookUrl are signer/webhook/URL
  // secrets — not listed. platformPayerPublicKey/platformReleaserPublicKey
  // are public Stellar addresses, safe to print.
  'payments.payoutPrivacyMode',
  'payments.payoutPrivacyPoolAddress',
  'payments.horizonUrl',
  'payments.prepareTtlSeconds',
  'payments.orderExpiryHours',
  'payments.refundGraceHours',
  'payments.prepareExpirySweepIntervalSeconds',
  'payments.escrowFundingStaleAfterSeconds',
  'payments.networkPassphrase',
  'payments.rpcUrl',
  'payments.sorobanRpcUrl',
  'payments.escrowEventPollIntervalSeconds',
  'payments.escrowTokenId',
  'payments.assetAllowlist',
  'payments.activeContractId',
  'payments.legacyContractIds',
  'payments.contractIds',
  'payments.escrowContracts',
  'payments.healthCheckEscrowId',
  'payments.startupCheckEnabled',
  'payments.assets',
  'payments.platformSignerMode',
  'payments.platformSignerTimeoutMs',
  'payments.platformPayerPublicKey',
  'payments.platformReleaserPublicKey',
  'payments.walletLinkUnverifiedFundingCutoff',
  'rateLimit.windowSeconds',
  'rateLimit.maxRequests',
  'referrals.pendingTtlDays',
  'referrals.expirySweepIntervalSeconds',
  'referrals.expiryReminderDays',
  'referrals.pendingStaleDays',
  'securityHeaders.hsts',
  'securityHeaders.hstsMaxAgeSeconds',
  // sep10.signingSecret is a signer key — not listed.
  'sep10.homeDomain',
  'sep10.webAuthDomain',
  'sep10.networkPassphrase',
  'sep10.horizonUrl',
  'sep10.challengeTimeoutSeconds',
  'compression.enabled',
  'compression.threshold',
  'http.keepAliveTimeout',
  'http.headersTimeout',
  'http.requestTimeout',
  'http.requestDeadline',
  'shutdownReadinessGraceMs',
  'port',
  // databaseUrl carries the DB password — never listed; `set`/`unset` only.
  'publicApiBaseUrl',
  'appBaseUrl',
  'sessions.maxActivePerUser',
  'specialtiesSymptomsCacheMaxAgeSeconds',
  'tokenPrune.graceHours',
  'tokenPrune.batchSize',
  'tokenPrune.maxBatchesPerRun',
  'tokenPrune.intervalSeconds',
  'trustProxy',
  'twoFactor.issuer',
  'twoFactor.requireForAdmin',
  'twoFactor.mfaTokenTtlMinutes',
  'twoFactor.recoveryCodeCount',
  'walletLink.cooldownHours',
]);

/** A printable array longer than this is summarized as `{ count }` instead
 * of listed in full — keeps the one startup log line bounded even if an
 * operator configures a long CORS allowlist. */
const LONG_ARRAY_SUMMARY_THRESHOLD = 10;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

/** "Configured" in the `set`/`unset` sense: present and non-empty. `0` and
 * `false` still count as set (a deliberately configured falsy value), but
 * `undefined`, `null`, `''` and `[]` are `unset`. */
function isConfigured(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function summarizeLeaf(path: string, value: unknown): unknown {
  if (!PRINTABLE_PATHS.has(path)) return isConfigured(value) ? 'set' : 'unset';
  if (value === undefined) return null;
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value) && value.length > LONG_ARRAY_SUMMARY_THRESHOLD) {
    return { count: value.length };
  }
  return value;
}

function summarizeValue(path: string, value: unknown): unknown {
  if (isPlainObject(value)) {
    const nested: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      nested[key] = summarizeValue(`${path}.${key}`, value[key]);
    }
    return nested;
  }
  return summarizeLeaf(path, value);
}

/**
 * Builds the redacted summary. Takes the config object as a parameter
 * (defaulting to the real one) so a unit test can pass a synthetic object
 * without reloading the module graph.
 */
export function buildConfigSummary(source: Record<string, unknown>): Record<string, unknown> {
  const summary: Record<string, unknown> = {};
  for (const key of Object.keys(source)) {
    summary[key] = summarizeValue(key, source[key]);
  }
  return summary;
}
