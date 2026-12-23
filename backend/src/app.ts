import express from 'express';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import compression from 'compression';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { config } from './config';
import { errorHandler } from './middleware/error-handler';
import { requestDeadline } from './middleware/deadline';
import { registerPatientExportSections } from './export-sections';
import { requestId } from './middleware/request-id';
import { requestLog } from './middleware/request-log';
import { securityHeaders } from './middleware/security-headers';
import * as moduleMounts from './mounts';
import { registerRetentionHolds } from './retention-holds';
import { getReadiness } from './health/readiness';
import { runWithRlsContext } from './db/prisma-client';
import { queryCountMiddleware } from './db/query-count';
import { HttpError } from './http-error';
import * as authService from './modules/auth/services';
import * as notificationsService from './modules/notifications/services';
import { createPostmarkAdapter } from './modules/notifications/channels/postmark';
import { createTwilioAdapter } from './modules/notifications/channels/twilio';

let notificationAdaptersRegistered = false;

export function createApp() {
  const app = express();
  // Phase 8, issue #332: don't advertise the framework.
  app.disable('x-powered-by');

  // Phase 8, issue #40: idempotent, so building the app twice is harmless.
  registerPatientExportSections();
  // Phase 8, issue #41: idempotent, so building the app twice is harmless.
  registerRetentionHolds();
  // Provider adapters receive recipients through auth's exported service;
  // they never cross the module boundary into the User repository.
  if (!notificationAdaptersRegistered) {
    notificationsService.registerChannelAdapter(createPostmarkAdapter(async (id) => {
      const recipient = await authService.getNotificationRecipient(id);
      return recipient ? { email: recipient.email, locale: recipient.locale } : null;
    }));
    notificationsService.registerChannelAdapter(createTwilioAdapter(async (id) => {
      const recipient = await authService.getNotificationRecipient(id);
      return recipient?.phone ? { phone: recipient.phone, locale: recipient.locale } : null;
    }));
    notificationAdaptersRegistered = true;
  }

  // Phase 8, issue #35: login throttling keys on the client IP, so the
  // proxy chain has to be resolved deliberately rather than guessed. See
  // config.trustProxy for why neither `true` nor the default is safe here.
  app.set('trust proxy', config.trustProxy);

  // Explicit allowlist per environment (Phase 8, issue #37) — see
  // config.corsOrigins. `credentials: true` is required for the refresh
  // cookie and is exactly why the allowlist can't be a wildcard.
  // Phase 8, issue #43: first, so every response (errors included) carries
  // an X-Request-Id and audit events can be tied back to it. Phase 9,
  // issue #477: cache preflight responses so browsers don't re-send OPTIONS.
  app.use(requestId);
  // Issue #454: one completion line per request, using the child logger
  // requestId just attached. Health probes are skipped inside.
  app.use(requestLog());
  // Phase 8, issue #332: before CORS and every route, so preflights, 401s
  // and error responses carry the headers too.
  app.use(securityHeaders(config.securityHeaders));
  // Issue #477: only an allowed origin's preflight carries Access-Control-Max-Age;
  // a disallowed origin gets the same answer as before, with nothing to cache.
  app.use(
    cors((req, callback) => {
      const origin = req.headers.origin;
      const allowed = origin !== undefined && config.corsOrigins.includes(origin);
      callback(null, {
        origin: config.corsOrigins,
        credentials: true,
        ...(allowed ? { maxAge: config.corsPreflightMaxAgeSeconds } : {}),
      });
    }),
  );
  // Phase 8, issue #335: answer 503 REQUEST_TIMEOUT instead of hanging when
  // a handler stalls. After CORS so the browser can read the 503.
  app.use(requestDeadline());
  app.use(express.json());
  app.use(cookieParser());
  // Issue #122: opt-in, per-request Prisma query counter for the query-budget
  // tests. Inert unless a request carries the test-only header (and never in
  // production), so this stays out of the way of real traffic.
  app.use(queryCountMiddleware);
  // Phase 9, issue #477: compress responses above a threshold that the client
  // accepts (gzip, brotli if supported). Controlled by env so a proxy that
  // already compresses can disable it.
  app.use(
    compression({
      enabled: config.compression.enabled,
      threshold: config.compression.threshold,
      // File downloads (the patient export streams with an exact
      // Content-Length) are sent as-is: compressing would drop that header.
      filter: (req, res) =>
        !/^attachment/i.test(String(res.getHeader('Content-Disposition') ?? '')) && compression.filter(req, res),
    }),
  );
  // Unauthenticated requests must not inherit a previous patient's identity.
  // Authenticated routes replace this with the verified JWT context.
  app.use((_req, _res, next) => runWithRlsContext({ userId: '', role: 'anonymous' }, next));

  app.get('/health/live', (_req, res) => res.status(200).json({ status: 'live' }));
  app.get('/health/ready', async (_req, res) => {
    const readiness = await getReadiness();
    res.status(readiness.status === 'ready' ? 200 : 503).json(readiness);
  });
  // Keep the original liveness path for existing monitors and clients.
  app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));
  if (config.notifications.openapi.expose) {
    // Load the static contract once at startup. Keeping filesystem access out
    // of the request handler avoids turning this public route into an
    // unbounded per-request file read.
    // `basename` rather than a '/backend' suffix: Windows cwd paths end in
    // '\backend', and a suffix check there resolved the file one level too deep.
    const cwdIsBackend = basename(process.cwd()) === 'backend';
    const openApiPath = join(process.cwd(), cwdIsBackend ? 'openapi.json' : 'backend/openapi.json');
    const openApiDocument = readFileSync(openApiPath, 'utf8');
    app.get('/openapi.json', (_req, res) => res.type('application/json').send(openApiDocument));
  }

  // Each module mounts its own routes (src/mounts.ts, one line per module).
  for (const mount of Object.values(moduleMounts)) mount(app);

  // Issue #332: an unmatched route answers with the JSON error envelope
  // instead of Express's built-in HTML page, so the API never serves HTML
  // (and that page can't replace the security headers set above).
  app.use(() => {
    throw new HttpError('ROUTE_NOT_FOUND', 'Not found.');
  });

  // Must be registered last — Express only routes errors here once every
  // other handler has had a chance to run.
  app.use(errorHandler);

  return app;
}
