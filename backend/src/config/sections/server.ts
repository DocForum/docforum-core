import { positiveNumber, requireEnv } from '../helpers';

// Compression (Phase 9, issue #478). Set to false to disable when a
// upstream proxy (e.g. Nginx, Render) already compresses. Threshold is the
// minimum response body size in bytes that will be compressed; responses
// smaller than this are left uncompressed.
export const compression = {
  enabled: positiveNumber(process.env.COMPRESSION_ENABLED, 1) !== 0,
  threshold: positiveNumber(process.env.COMPRESSION_THRESHOLD_BYTES, 1024),
} as const;

// HTTP server timeouts (Phase 8, issue #335), all in milliseconds.
// - keepAliveTimeout must stay above the reverse proxy's idle timeout, or
//   Node closes a pooled connection the proxy is about to reuse and the
//   client sees a 502. Render's proxy keeps idle connections for up to
//   5 minutes, so the default is just above that.
// - headersTimeout / requestTimeout bound how long a client may take to
//   send its headers / whole request (slow-loris protection). They do not
//   limit how long a response (e.g. the SSE stream) stays open.
// - requestDeadline is the per-request deadline middleware's budget for
//   producing a response on non-streaming routes (middleware/deadline.ts).
export const http = {
  keepAliveTimeout: positiveNumber(process.env.HTTP_KEEP_ALIVE_TIMEOUT_MS, 305_000),
  headersTimeout: positiveNumber(process.env.HTTP_HEADERS_TIMEOUT_MS, 30_000),
  requestTimeout: positiveNumber(process.env.HTTP_REQUEST_TIMEOUT_MS, 120_000),
  requestDeadline: positiveNumber(process.env.HTTP_REQUEST_DEADLINE_MS, 30_000),
} as const;

// Grace period after readiness flips to `draining` before the HTTP server
// closes (Phase 9, issue #546), in milliseconds. Lets a load balancer notice
// the 503 before new connections stop being accepted. 0 keeps the immediate
// close. Negative or non-numeric values fall back to 0.
const rawShutdownReadinessGraceMs = Number(process.env.SHUTDOWN_READINESS_GRACE_MS);
export const shutdownReadinessGraceMs =
  process.env.SHUTDOWN_READINESS_GRACE_MS !== undefined &&
  Number.isFinite(rawShutdownReadinessGraceMs) &&
  rawShutdownReadinessGraceMs >= 0
    ? rawShutdownReadinessGraceMs
    : 0;

export const port = Number(process.env.PORT ?? 4000);
export const databaseUrl = requireEnv('DATABASE_URL');
const publicApiUrl = new URL(
  process.env.PUBLIC_API_BASE_URL ??
    (process.env.NODE_ENV === 'production' ? requireEnv('PUBLIC_API_BASE_URL') : 'http://localhost:4000'),
);
if (!['http:', 'https:'].includes(publicApiUrl.protocol) || publicApiUrl.pathname !== '/' || publicApiUrl.search || publicApiUrl.hash) {
  throw new Error('PUBLIC_API_BASE_URL must be an HTTP(S) origin without a path, query or fragment.');
}
if (process.env.NODE_ENV === 'production' && publicApiUrl.protocol !== 'https:') {
  throw new Error('PUBLIC_API_BASE_URL must use HTTPS in production.');
}
export const publicApiBaseUrl = publicApiUrl.origin;

// Base URL of docforum-web, used to build the link in outbound
// notifications (password reset today). Not a provider decision — see
// issue #17 — just the URL the recipient is sent to.
export const appBaseUrl = process.env.APP_BASE_URL ?? 'http://localhost:5173';
