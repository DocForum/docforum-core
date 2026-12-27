# Transactional Outbox

`publish(tx, type, payload)` validates and inserts an `OutboxEvent` using the
caller-provided Prisma transaction. Producers must call it inside the same
transaction as the domain change; the event is therefore present if and only
if that change commits. Never send email, SMS, or invoke event handlers inside
the producer's transaction.

The worker claims rows with `FOR UPDATE SKIP LOCKED`, then calls the registered
handler outside the claim transaction. Delivery is **at least once**: a process
can crash after a handler's side effect but before the event is marked
processed. Every handler must therefore be idempotent. The booking notification
handler uses `Notification.sourceEventId` as a unique idempotency key.

Failures retry with bounded exponential backoff. After `OUTBOX_MAX_ATTEMPTS`
attempts (default 5, configurable — see `src/config/sections/outbox.ts` and
`src/jobs/README.md`) the event is marked `dead`; `lastError` stores only a
stable error code, never an exception message or event payload. Admins can
inspect bounded dead-letter metadata at `GET /admin/outbox/dead-letters`;
payloads are never returned by that endpoint.

Register handlers before dispatch starts. Producers may publish only event
types and payloads in `eventPayloadSchemas`.

When a dead letter needs action, follow the
[outbox dead-letter runbook](../../../docs/runbooks/outbox-dead-letters.md).

## Event catalogue

**Rule for new events:** a new event type needs a payload schema in
`eventPayloadSchemas` (`index.ts`), a handler registered in
`registerDomainEventHandlers` (`handlers.ts`), and a row in this table, all in
the same PR; `tests/unit/events-readme.test.ts` fails when a schema has no row.

Payload columns list field names only. "Producer" is the module and the
function that calls `publish()` inside its own transaction.

| Event type | Producer | Payload fields | Handler and what it does | Idempotent, and how |
|---|---|---|---|---|
| `appointment.booked` | appointments: `bookSlot`, `bookForReferral`, `bookForFollowUp` (`modules/appointments/services/index.ts`) | `appointmentId`, `patientUserId` | `notificationsService.notify(patientUserId, 'booking_confirmed', { appointmentId })`: an in-app notification, real-time fan-out and any registered channel adapters. | Yes. The event id is passed as `Notification.sourceEventId`, which is unique; a redelivery finds the existing notification and skips fan-out and the channel adapters. |
| `referral.created` | referrals: `createReferral`, `createReferralBatch` (`modules/referrals/services/index.ts`) | `referralId`, `patientUserId` (null for a dependent profile) | `notificationsService.notify(patientUserId, 'referral_created', { referralId })` when `patientUserId` is set; skips dependent profiles. | Yes. The event id is passed as `Notification.sourceEventId`, which is unique, so a redelivery skips the duplicate notification. |
| `referral.responded` | referrals: `acceptReferral`, `declineReferral` (`modules/referrals/services/index.ts`). Published only after the conditional status update succeeds. | `referralId`, `referringDoctorUserId`, `outcome` (`accepted` or `declined`). The decline reason is not in the payload. | `notificationsService.notify(referringDoctorUserId, 'referral_updated', { referralId })` (issue #443). | Yes. The event id is passed as `Notification.sourceEventId`, which is unique, so a redelivery skips the duplicate notification. |
| `consultation.message.created` | consultations: `postMessage` (`modules/consultations/services/messages.ts`) | `consultationId`, `messageId`, `senderUserId`, `recipientUserId` (null for a dependent profile) | `notificationsService.notify(recipientUserId, 'consultation_message', { consultationId, messageId })` when `recipientUserId` is set; skips dependent profiles (issue #446). | Yes. The event id is passed as `Notification.sourceEventId`, which is unique, so a redelivery skips the duplicate notification. |
| `order.fulfilled` | prescriptions: `applyFulfillmentStatus` (`modules/prescriptions/services/index.ts`); lab-orders: `applyFulfillmentStatus` (`modules/lab-orders/services/index.ts`). Published only when the conditional status UPDATE changed the order. | `orderType` (`prescription` or `lab_order`), `orderId` | `paymentsService.releaseEscrowForFulfilledOrder`: SDK `release` on the order's escrow, then `escrowed -> released` with a `payment_intent.released` audit row (`settlementSource: automatic`). Holds (throws, so the outbox retries) while the facility payee link is not yet effective (issue #328). **Moves money.** | Locally, yes: it does nothing unless the intent is `escrowed`, and the status write is a conditional UPDATE, so a duplicate delivery or a release/refund race commits at most once. An SDK `NotFunded` answer moves the intent to `failed` instead of retrying. The chain call happens before the local write, so a crash between the two leaves the intent `escrowed` and the redelivery calls the contract again; check the chain before retrying (see the runbook). |
| `order.rejected` | pharmacy-orders: `updateFulfillmentItem`, `updateFulfillmentRecord` (`modules/pharmacy-orders/services/index.ts`). Published only when no fulfillment record is open and nothing was dispensed. | `orderType`, `orderId` | `paymentsService.refundEscrowForUnfulfilledOrder`: SDK `refund`, then `escrowed -> refunded` with a `payment_intent.refunded` audit row and a best-effort `payment_refunded` notification. **Moves money.** | As for `order.fulfilled`. The refund notification is sent without a `sourceEventId`, but only after the conditional write succeeds, so a duplicate delivery that finds the intent already `refunded` sends nothing. |
| `order.expired` | lab-orders: `expireLabOrder` (`modules/lab-orders/services/index.ts`), called by `jobs/lab-order-expiry.ts`. Published only when the `issued -> expired` UPDATE changed the row. | `orderType`, `orderId` | Same handler as `order.rejected`: refund the escrow. **Moves money.** | As for `order.rejected`. |
| `lab.result.attached` | orders: `attachLabResult` (`modules/orders/services/lab-results.ts`). Published inside the same transaction that stores the result. | `labResultId`, `labOrderId` | `ordersService.getLabResultNotificationTargets` resolves the patient and ordering doctor. The patient gets `results_available`; the doctor gets `results_available` for a normal result or `lab_result_abnormal` with the severity code otherwise (issue #445). | Yes. The notification is keyed on `sourceEventId` (`\`${event.id}:patient\`` / `\`${event.id}:doctor\``), which is unique, so a redelivery skips the duplicate. |
| `order.issued` | orders: `issuePrescription`, `issueLabOrder` (`modules/orders/services/index.ts`), corrections included. Published inside the transaction that creates the order. | `orderType` (`prescription` or `lab_order`), `orderId`, `patientUserId` (null for a dependent profile) | `notificationsService.notify(patientUserId, 'order_ready', { orderId, orderType })` when `patientUserId` is set; skips dependent profiles (issue #444). | Yes. The event id is passed as `Notification.sourceEventId`, which is unique, so a redelivery skips the duplicate notification. |
| `order.expiry_reminder` | lab-orders: `remindLabOrderExpiry` (`modules/lab-orders/services/index.ts`), called by `jobs/lab-order-expiry.ts`'s `runRemindExpiringLabOrders` sweep (issue #543). Published only when the conditional `expiryReminderSentAt: null -> now` UPDATE changed the row. | `orderType` (`lab_order`), `orderId` | **None registered.** The dispatcher dead-letters the event on its first claim with `lastError: 'NO_HANDLER'`, same as `consultation.message.created`. The row exists as the notification hook point for the reminder. | Not applicable: nothing runs. The conditional UPDATE still guarantees the sweep marks and publishes for a given order at most once. |
