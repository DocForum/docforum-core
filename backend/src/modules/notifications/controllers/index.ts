import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../../../http-error';
import { getParam } from '../../../request-params';
import * as notificationsService from '../services';
import { notificationPayloadSchemas } from '../services';
import { getNotificationRecipient, verifyAccessToken } from '../../auth/services';
import { notificationHub, tokenExpiredFrame } from '../services/stream';

// Issue #548: one value or a comma-separated list of `NotificationType`
// keys. Unknown values are a 400 (validated against notificationPayloadSchemas,
// not a free-standing enum), never silently dropped to an empty filter.
const notificationTypeSchema = z.enum(
	Object.keys(notificationPayloadSchemas) as [keyof typeof notificationPayloadSchemas, ...(keyof typeof notificationPayloadSchemas)[]],
);

const typeFilterSchema = z
	.string()
	.min(1)
	.optional()
	.transform((value, ctx) => {
		if (value === undefined) return undefined;
		const values = value.split(',').map((entry) => entry.trim());
		const parsed = values.map((entry) => notificationTypeSchema.safeParse(entry));
		const invalid = parsed.find((result) => !result.success);
		if (invalid) {
			ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Invalid notification type in "${value}".` });
			return z.NEVER;
		}
		return parsed.map((result) => (result as { success: true; data: keyof typeof notificationPayloadSchemas }).data);
	});

const listQuerySchema = z.object({
	unread: z.enum(['true', 'false']).default('false'),
	limit: z.coerce.number().int().min(1).max(100).default(50),
	cursor: z.string().min(1).max(256).optional(),
	type: typeFilterSchema,
}).strict();

const unreadCountQuerySchema = z.object({
	type: typeFilterSchema,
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
		types: query.type,
	});
	res.status(200).json(result);
}

export async function unreadCount(req: Request, res: Response) {
	const { type } = unreadCountQuerySchema.parse(req.query);
	const count = await notificationsService.getUnreadCount(getUserId(req), type);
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

async function currentPhoneOrThrow(userId: string): Promise<string> {
	const recipient = await getNotificationRecipient(userId);
	if (!recipient?.phone) {
		throw new HttpError('SMS_PHONE_REQUIRED', 'Set a phone number before changing SMS consent.');
	}
	return recipient.phone;
}

/** `POST /notifications/sms/opt-in` — consent for the caller's current number. */
export async function optInSms(req: Request, res: Response) {
	const userId = getUserId(req);
	const phone = await currentPhoneOrThrow(userId);
	await notificationsService.optSmsIn(userId, phone);
	res.status(200).json({ phone, status: 'opted_in' });
}

/** `POST /notifications/sms/opt-out` — withdraw consent for the current number. */
export async function optOutSms(req: Request, res: Response) {
	const userId = getUserId(req);
	const phone = await currentPhoneOrThrow(userId);
	await notificationsService.optSmsOut(userId, phone);
	res.status(200).json({ phone, status: 'opted_out' });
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

export function stream(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const userId = req.user.id;

  // The access token expires mid-stream. Read its `exp` to schedule the close.
  const token = req.headers.authorization?.slice('Bearer '.length) ?? '';
  const exp = (verifyAccessToken(token) as { exp?: number }).exp;

  // Registering first means a 429 is returned before any stream headers go out.
  const unsubscribe = notificationHub.subscribe(userId, {
    write: (frame: string) => res.write(frame),
  });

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

  // `Last-Event-ID` is accepted but not replayed yet; see services/stream.ts.
  const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), streamTimings.heartbeatMs);
  const expiry =
    exp === undefined
      ? undefined
      : setTimeout(() => {
          res.write(tokenExpiredFrame());
          res.end();
        }, Math.max(0, exp * 1000 - Date.now()));

  req.on('close', () => {
    clearInterval(heartbeat);
    if (expiry) clearTimeout(expiry);
    unsubscribe();
  });
}
