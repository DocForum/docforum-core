import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../../../http-error';
import { getParam } from '../../../request-params';
import * as notificationsService from '../services';
import { verifyAccessToken } from '../../auth/services';
import { formatSseEvent, notificationHub, tokenExpiredFrame } from '../services/stream';

const listQuerySchema = z.object({
	unread: z.enum(['true', 'false']).default('false'),
	limit: z.coerce.number().int().min(1).max(100).default(50),
	cursor: z.string().min(1).max(256).optional(),
}).strict();

function getUserId(req: Request): string {
	if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
	return req.user.id;
}

export async function list(req: Request, res: Response) {
	const query = listQuerySchema.parse(req.query);
	const result = await notificationsService.listMyNotifications(getUserId(req), {
		unreadOnly: query.unread === 'true',
		limit: query.limit,
		cursor: query.cursor,
	});
	res.status(200).json(result);
}

export async function unreadCount(req: Request, res: Response) {
	const count = await notificationsService.getUnreadCount(getUserId(req));
	res.status(200).json({ count });
}

export async function markRead(req: Request, res: Response) {
	const notification = await notificationsService.markMyNotificationRead(getUserId(req), getParam(req, 'id'));
	res.status(200).json(notification);
}

export async function markAllRead(req: Request, res: Response) {
	const result = await notificationsService.markAllMyNotificationsRead(getUserId(req));
	res.status(200).json({ updated: result.count });
}

// SSE stream endpoint (issue #97).

/**
 * Heartbeat comment interval. Keeps proxies from closing an idle stream.
 * Mutable only so integration tests can shorten it (issue #331); read at
 * connect time, so a change applies to streams opened afterwards.
 */
export const streamTimings = { heartbeatMs: 15_000 };
/** Client retry hint sent once on connect, in milliseconds. */
const RETRY_MS = 5_000;

function frameId(frame: string): string | undefined {
  const match = /^id: (.+)$/m.exec(frame);
  return match?.[1];
}

export async function stream(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const userId = req.user.id;

  // The access token expires mid-stream. Read its `exp` to schedule the close.
  const token = req.headers.authorization?.slice('Bearer '.length) ?? '';
  const exp = (verifyAccessToken(token) as { exp?: number }).exp;
  const lastEventIdHeader = req.headers['last-event-id'];
  const lastEventId = typeof lastEventIdHeader === 'string' ? lastEventIdHeader.trim() : undefined;

  // Buffer live frames while the replay query runs, so an event that arrives
  // live and is also replayed is only sent once (issue #448).
  let replaying = !!lastEventId;
  const buffered: string[] = [];
  const writeFrame = (frame: string) => {
    if (replaying) buffered.push(frame);
    else res.write(frame);
  };

  // Registering first means a 429 is returned before any stream headers go out.
  const unsubscribe = notificationHub.subscribe(userId, { write: writeFrame });

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream');
  // `no-store` like every other response (issue #332); `no-transform` keeps
  // proxies from compressing/buffering the stream.
  res.setHeader('Cache-Control', 'no-store, no-transform');
  res.setHeader('Connection', 'keep-alive');
  // Stops nginx-style proxies from buffering the stream. Render's proxy honours it too.
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  res.write(`retry: ${RETRY_MS}\n\n`);

  const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), streamTimings.heartbeatMs);
  const expiry =
    exp === undefined
      ? undefined
      : setTimeout(() => {
          res.write(tokenExpiredFrame());
          res.end();
        }, Math.max(0, exp * 1000 - Date.now()));

  let closed = false;
  req.on('close', () => {
    closed = true;
    clearInterval(heartbeat);
    if (expiry) clearTimeout(expiry);
    unsubscribe();
  });

  const replayedIds = new Set<string>();
  if (lastEventId) {
    // Unknown or foreign ids are treated as no header, without an error.
    const replay = await notificationsService.getReplayAfter(userId, lastEventId);
    if (!closed) {
      if (replay?.resync) {
        res.write(formatSseEvent({ event: 'resync', data: { reason: 'replay-limit-exceeded' } }));
      } else if (replay) {
        for (const notification of replay.notifications) {
          replayedIds.add(notification.id);
          res.write(
            formatSseEvent({
              id: notification.id,
              event: 'notification',
              data: { id: notification.id, type: notification.type },
            }),
          );
        }
      }
    }
  }
  replaying = false;
  if (!closed) {
    for (const frame of buffered) {
      const id = frameId(frame);
      if (id && replayedIds.has(id)) continue;
      res.write(frame);
    }
  }
  buffered.length = 0;
}
