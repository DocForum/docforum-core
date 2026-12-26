// One structured line per completed HTTP request (Phase 9, issue #454).
//
// The route template is logged, never the raw path or query string: search
// terms and tokens embedded in paths (the ICS feed, for one) must not reach
// the logs. Health probes are skipped so they do not flood the line count.
// The SSE stream is expected to stay open, so it logs at info on close with
// its real duration instead of being reported as a slow request.
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config';
import { logger } from '../logger';

export interface RequestLogOptions {
  slowRequestMs?: number;
  now?: () => number;
}

function routeTemplate(req: Request): string {
  const path = req.route?.path;
  if (typeof path !== 'string') return 'unmatched';
  return `${req.baseUrl}${path}`;
}

function isHealthProbe(req: Request): boolean {
  return req.path === '/health' || req.path.startsWith('/health/');
}

function isEventStream(res: Response): boolean {
  const contentType = res.getHeader('content-type');
  return typeof contentType === 'string' && contentType.startsWith('text/event-stream');
}

export function requestLog(options: RequestLogOptions = {}) {
  const slowRequestMs = options.slowRequestMs ?? config.log.slowRequestMs;
  const now = options.now ?? (() => performance.now());

  return function requestLogMiddleware(req: Request, res: Response, next: NextFunction) {
    if (isHealthProbe(req)) {
      next();
      return;
    }

    const startedAt = now();
    let logged = false;

    const logOnce = (aborted: boolean) => {
      if (logged) return;
      logged = true;

      const durationMs = Math.max(0, Math.round(now() - startedAt));
      const fields = {
        method: req.method,
        route: routeTemplate(req),
        status: res.statusCode,
        durationMs,
        userRole: req.user?.role ?? null,
        aborted,
      };
      const log = req.log ?? logger;

      if (!isEventStream(res) && durationMs > slowRequestMs) {
        log.warn(fields, aborted ? 'Slow request aborted' : 'Slow request completed');
      } else {
        log.info(fields, aborted ? 'Request aborted' : 'Request completed');
      }
    };

    res.once('finish', () => logOnce(false));
    res.once('close', () => logOnce(true));
    next();
  };
}
