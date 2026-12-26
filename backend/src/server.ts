import { createApp } from './app';
import { config } from './config';
import { logger } from './logger';
import { buildConfigSummary } from './config/config-summary';
import { validatePlatformSigners } from './modules/payments/services/platform-signers';
import { validateSep10Config, validateWalletLinkConfig, verifyPaymentsNetwork } from './modules/payments/services';
import { prisma } from './db/prisma-client';
import { beginShutdown } from './health/shutdown';
import { startBackgroundJobs } from './jobs/background-jobs';
import { closeAllNotificationStreams } from './modules/notifications/services';

const app = createApp();

let server: ReturnType<typeof app.listen> | undefined;
let shuttingDown = false;

// Every background job is started exactly once here; stopAll() stops all of
// them on shutdown (issue #452).
const stopBackgroundJobs = startBackgroundJobs();

// Startup logging via the structured logger (Phase 9, issue #341). Issue
// #540: a redacted summary of the effective configuration follows in the
// same line's `config` field — job intervals, feature switches, storage
// driver, payments network, CORS origins, rate-limit budgets and the like
// as-is; anything secret-bearing (JWT/signer/provider/webhook secrets, the
// database URL) as `"set"`/`"unset"` only (config/config-summary.ts).
logger.info({ config: buildConfigSummary(config) }, 'backend startup starting');

async function startServer() {
  await Promise.all([validatePlatformSigners(), verifyPaymentsNetwork(), validateSep10Config()]);
  validateWalletLinkConfig();
  if (shuttingDown) return;
  server = app.listen(config.port, () => {
    logger.info(`docforum-core backend listening on :${config.port}`);
  });
  // Phase 8, issue #335: slow-client limits and a keep-alive above the
  // proxy's idle timeout (config.http documents the values). Node requires
  // headersTimeout <= requestTimeout.
  server.keepAliveTimeout = config.http.keepAliveTimeout;
  server.headersTimeout = Math.min(config.http.headersTimeout, config.http.requestTimeout);
  server.requestTimeout = config.http.requestTimeout;
}

void startServer().catch((_error: unknown) => {
  process.exitCode = 1;
});

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  // Readiness answers 503 `draining` from this point on (issue #546).
  beginShutdown();
  // eslint-disable-next-line no-console
   logger.info(`[shutdown] ${signal} received; draining HTTP requests`);
  // Issue #545: tell open SSE clients to reconnect before closing the server.
  closeAllNotificationStreams();
  // Stop every background job before the HTTP listener closes and Prisma
  // disconnects, so no job can claim work against a disconnecting client.
  await stopBackgroundJobs();
  // Give the load balancer time to observe the not-ready answer before the
  // listener closes (issue #546). Default 0 keeps the previous timing.
  if (config.shutdownReadinessGraceMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, config.shutdownReadinessGraceMs));
  }
  if (server) {
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => server?.closeAllConnections(), 10_000);
      server!.close(() => {
        clearTimeout(timeout);
        resolve();
      });
    });
  }
  await prisma.$disconnect();
}

process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
process.on('SIGINT', () => { void shutdown('SIGINT'); });
