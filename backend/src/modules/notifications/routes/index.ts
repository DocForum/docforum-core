// notifications routes. Mounted at `/notifications` in app.ts.
import { Router } from 'express';
import { authenticate } from '../../../middleware/auth';
import * as notificationsController from '../controllers';
import * as webhooks from '../controllers/webhooks';

export const notificationsRouter = Router();

notificationsRouter.post('/webhooks/postmark', webhooks.postmark);
notificationsRouter.post('/webhooks/twilio', webhooks.twilio);

notificationsRouter.use(authenticate);
notificationsRouter.get('/', notificationsController.list);
notificationsRouter.get('/unread-count', notificationsController.unreadCount);
notificationsRouter.post('/read-all', notificationsController.markAllRead);
// Issue #450 — consent for the caller's current number. Registered before
// `/:id/read` so `sms` is never treated as a notification id.
notificationsRouter.post('/sms/opt-in', notificationsController.optInSms);
notificationsRouter.post('/sms/opt-out', notificationsController.optOutSms);
notificationsRouter.post('/:id/read', notificationsController.markRead);
// Server-Sent Events stream for the caller's own notifications (issue #97).
notificationsRouter.get('/stream', authenticate, notificationsController.stream);
