// Domain-event handlers. Registration happens once, before dispatch starts
// (src/jobs/outbox-events.ts). Every handler must be idempotent: the outbox
// delivers at least once, including after a crash between the side effect and
// the "processed" write (see ./README.md).
import * as notificationsService from '../modules/notifications/services';
import * as ordersService from '../modules/orders/services';
import * as paymentsService from '../modules/payments/services';
import { registerHandler } from './index';

export function registerDomainEventHandlers(): () => void {
	const unregister = [
		registerHandler('appointment.booked', async (event) => {
			const payload = event.payload as { appointmentId: string; patientUserId: string };
			await notificationsService.notify(
				payload.patientUserId,
				'booking_confirmed',
				{ appointmentId: payload.appointmentId },
				{ sourceEventId: event.id },
			);
		}),

		// Issue #442: notify the patient when a referral is created. A dependent
		// profile has no login (`patientUserId` is null), so nobody is notified
		// for it — the guardian sees the referral when acting for the dependent.
		registerHandler('referral.created', async (event) => {
			const payload = event.payload as { referralId: string; patientUserId: string | null };
			if (!payload.patientUserId) return;
			await notificationsService.notify(
				payload.patientUserId,
				'referral_created',
				{ referralId: payload.referralId },
				{ sourceEventId: event.id },
			);
		}),

		// Issues #83/#84 — automatic escrow settlement. The producer published
		// these inside the transaction that actually transitioned the order, so
		// reaching this handler means the order really is fulfilled/rejected/
		// expired. The payments services are idempotent and handle the on-chain
		// NotFunded case as a terminal reconcile rather than throwing.
		registerHandler('order.fulfilled', async (event) => {
			const payload = event.payload as {
				orderType: 'prescription' | 'lab_order';
				orderId: string;
			};
			await paymentsService.releaseEscrowForFulfilledOrder(payload);
		}),

		registerHandler('order.rejected', async (event) => {
			const payload = event.payload as {
				orderType: 'prescription' | 'lab_order';
				orderId: string;
			};
			await paymentsService.refundEscrowForUnfulfilledOrder(payload);
		}),

		registerHandler('order.expired', async (event) => {
			const payload = event.payload as {
				orderType: 'prescription' | 'lab_order';
				orderId: string;
			};
			await paymentsService.refundEscrowForUnfulfilledOrder(payload);
		}),

		// Issue #446: a new thread message notifies the other participant. A
		// dependent profile has no login, so there is nobody to notify.
		registerHandler('consultation.message.created', async (event) => {
			const payload = event.payload as {
				consultationId: string;
				messageId: string;
				senderUserId: string;
				recipientUserId: string | null;
			};
			if (!payload.recipientUserId) return;
			await notificationsService.notify(
				payload.recipientUserId,
				'consultation_message',
				{ consultationId: payload.consultationId, messageId: payload.messageId },
				{ sourceEventId: event.id },
			);
		}),

		// Issue #444: the patient is told an order is ready for the next step.
		// Ids only; the patient fetches the order through the authenticated API.
		registerHandler('order.issued', async (event) => {
			const payload = event.payload as {
				orderType: 'prescription' | 'lab_order';
				orderId: string;
				patientUserId: string | null;
			};
			if (!payload.patientUserId) return;
			await notificationsService.notify(
				payload.patientUserId,
				'order_ready',
				{ orderId: payload.orderId, orderType: payload.orderType },
				{ sourceEventId: event.id },
			);
		}),

		// Issue #443: the referring doctor learns the patient accepted or
		// declined. The decline reason stays behind the authenticated route.
		registerHandler('referral.responded', async (event) => {
			const payload = event.payload as {
				referralId: string;
				referringDoctorUserId: string;
				outcome: 'accepted' | 'declined';
			};
			await notificationsService.notify(
				payload.referringDoctorUserId,
				'referral_updated',
				{ referralId: payload.referralId },
				{ sourceEventId: event.id },
			);
		}),

		// Issue #445: notify the patient (always) and the ordering doctor
		// (normal results: results_available; abnormal/critical: the existing
		// lab_result_abnormal alert, never a second notification).
		registerHandler('lab.result.attached', async (event) => {
			const payload = event.payload as { labResultId: string; labOrderId: string };
			const target = await ordersService.getLabResultNotificationTargets(payload.labResultId);
			if (!target) return;
			if (target.patientUserId) {
				await notificationsService.notify(
					target.patientUserId,
					'results_available',
					{ labOrderId: target.labOrderId },
					{ sourceEventId: `${event.id}:patient` },
				);
			}
			if (!target.doctorUserId) return;
			if (target.abnormality === 'normal') {
				await notificationsService.notify(
					target.doctorUserId,
					'results_available',
					{ labOrderId: target.labOrderId },
					{ sourceEventId: `${event.id}:doctor` },
				);
			} else {
				await notificationsService.notify(
					target.doctorUserId,
					'lab_result_abnormal',
					{ labResultId: target.labResultId, labOrderId: target.labOrderId, severity: target.abnormality },
					{ sourceEventId: `${event.id}:doctor` },
				);
			}
		}),
	];

	return () => {
		for (const remove of unregister) remove();
	};
}
