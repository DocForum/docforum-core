# Outbox dead-letters runbook

Scope: what an operator does when a transactional-outbox event is marked
`dead`. Written against `backend/src/jobs/outbox-events.ts` (the dispatcher),
`backend/src/events/` (schemas, handlers, the admin route) and the payments
settlement code as they are on `main`. Where a step needs something that does
not exist yet, this runbook says so. For what each event type is and which
handler runs for it, see the "Event catalogue" in
`backend/src/events/README.md`.

> **Money warning.** `order.fulfilled` releases an escrow to the facility;
> `order.rejected` and `order.expired` refund it. Never retry one of these, by
> any method, until you have checked the escrow's state **on chain** and found
> it still funded. The settlement handler calls the contract before it writes
> the intent's new status, so an intent can still say `escrowed` after the
> money has already moved. Retrying then sends a second settlement call for an
> escrow that is already settled. See [Financial events](#financial-events-check-the-chain-first).

## How an event becomes a dead letter

The worker (`startOutboxEventJobs`) runs every 5 seconds and claims up to 25
events per pass with `FOR UPDATE SKIP LOCKED`, oldest first. A claim sets
`status = 'processing'`, adds one to `attempts` and starts a 60-second lease
(`lockedAt`). Then, per event:

- **No handler registered for the type:** the event is marked `dead` straight
  away with `lastError = 'NO_HANDLER'`, after one attempt. Nothing is retried.
- **The handler returns:** the event is `processed`.
- **The handler throws:** the event goes back to `pending` with
  `lastError = 'HANDLER_FAILED'` and waits 5, 10, 20, then 40 seconds before
  the next attempt (`RETRY_BASE_MS * 2^(attempt - 1)`; the one-hour cap in the
  code is never reached with five attempts). If the fifth attempt also throws,
  the event is marked `dead`, still with `HANDLER_FAILED`. From first attempt to
  dead letter is therefore only a couple of minutes.
- **The process dies mid-handler on the fifth attempt:** the lease runs out,
  and the next claim pass marks the event `dead` with
  `lastError = 'MAX_ATTEMPTS_EXCEEDED'`. (A crash on an earlier attempt just
  lets the event be claimed again once the lease expires.)

`HANDLER_FAILED` on a row whose `status` is still `pending` is a retry in
progress, not a dead letter. Only `status = 'dead'` rows need this runbook.

## What each `lastError` means

These are the only three values the dispatcher writes. The exception itself
is deliberately not stored, and the dispatcher does not log it either, so the
cause has to be worked out from the event type and the state of the records it
touches.

| `lastError` | Meaning | Did the handler's side effect happen? | Usual cause |
|---|---|---|---|
| `NO_HANDLER` | No handler was registered for `type` when the worker claimed it. | No: no handler ran. | Today, every `consultation.message.created` event: that type has a schema but no handler yet (it is the Phase 6 notification hook point), so each posted consultation message adds one of these. For any other type it means a process ran the dispatcher without `registerDomainEventHandlers`, or a type was renamed. |
| `HANDLER_FAILED` | The handler threw on all five attempts. | Unknown for each attempt: a handler can fail after its side effect. | Booking notification: an invalid notification payload or a database error. Settlement: payments not configured (`requirePaymentsConfig`), no recorded contract id, an RPC or contract error, or, for a release, a facility payee link that is not yet effective (issue #328), which is a deliberate hold. |
| `MAX_ATTEMPTS_EXCEEDED` | The fifth attempt was claimed and never reported back before its lease expired. | Unknown: the process may have died before or after the side effect. | A crash, an OOM kill or a deploy during the last attempt. |

## Listing dead letters

`GET /admin/outbox/dead-letters` (admin role). The only query parameter is
`limit`, 1–100, default 50.

```bash
curl -s -H "Authorization: Bearer $ADMIN_ACCESS_TOKEN" \
  "$API_BASE_URL/admin/outbox/dead-letters?limit=100"
```

```json
{
  "items": [
    {
      "id": "<event-id>",
      "type": "order.fulfilled",
      "attempts": 5,
      "lastError": "HANDLER_FAILED",
      "createdAt": "<timestamp>",
      "deadLetteredAt": "<timestamp>"
    }
  ]
}
```

Items are newest dead letter first. The endpoint never returns payloads, and
it has no cursor: past the newest 100 you need the database. `GET
/admin/overview` has an `outbox-backlog` section that counts dead events plus
pending events older than `OUTBOX_PENDING_BACKLOG_MINUTES` (default 10). Expect
that count to grow with consultation traffic while `consultation.message.created`
has no handler.

The payload is needed to know which appointment or order an event is about.
Payloads hold ids only, but read them in the database, not in a shared channel:

```sql
SELECT id, type, attempts, "lastError", payload, "createdAt", "deadLetteredAt"
FROM "OutboxEvent"
WHERE id = '<event-id>' AND status = 'dead';
```

## Triage by event type

**`consultation.message.created` with `NO_HANDLER`.** Expected until a handler
exists. The message itself was stored, so nothing was lost. Do not requeue:
it would dead-letter again on its first claim.

**`appointment.booked`.** The handler creates the patient's
`booking_confirmed` notification, keyed on the event id
(`Notification.sourceEventId` is unique). Check whether the notification
exists:

```sql
SELECT id, "createdAt" FROM "Notification" WHERE "sourceEventId" = '<event-id>';
```

If it exists, the side effect happened and there is nothing to do. If it
doesn't, the event is safe to requeue (see [Retrying](#retrying-an-event)),
because a duplicate delivery finds the existing notification and sends nothing
twice.

**`order.fulfilled`, `order.rejected`, `order.expired`.** Go to the next
section before doing anything.

## Financial events: check the chain first

`order.fulfilled` calls `releaseEscrowForFulfilledOrder` (SDK `release`).
`order.rejected` and `order.expired` call `refundEscrowForUnfulfilledOrder`
(SDK `refund`). Both share one path, `settleEscrowForOrder` in
`backend/src/modules/payments/services/index.ts`:

1. It does nothing unless the order's `PaymentIntent` is `escrowed` with an
   `escrowId`. This is the duplicate-delivery guard.
2. For a release, it refuses (throws) while the facility payee link is not yet
   effective.
3. It calls the contract.
4. Only then does it write `escrowed -> released|refunded` with a conditional
   UPDATE and an audit row. If the contract answers `NotFunded`, it writes
   `escrowed -> failed` with a `payment_intent.settlement_not_funded` audit row
   instead.

Step 3 comes before step 4, so a crash or a failed database write between them
leaves an intent that says `escrowed` for an escrow the contract has already
settled. That is why the local status alone is never enough.

Work through these steps in order:

1. **Find the order.** Read `payload.orderType` and `payload.orderId` from the
   event (query above).
2. **Find the intent.**

   ```sql
   SELECT id, status, "escrowId", "sorobanContractId", amount, "assetCode"
   FROM "PaymentIntent"
   WHERE "prescriptionId" = '<orderId>'   -- orderType = 'prescription'
      OR "labOrderId" = '<orderId>';      -- orderType = 'lab_order'
   ```

3. **Read its audit trail.**
   `GET /admin/audit-events?entityType=PaymentIntent&entityId=<intentId>`.
   `payment_intent.released` / `payment_intent.refunded` with
   `metadata.settlementSource: 'automatic'` means a later delivery settled it.
   With a named admin actor, someone settled it by hand.
4. **Read the chain.** Look up `escrowId` on `sorobanContractId` with your RPC
   or explorer. Also check `GET /admin/payments/escrow-events` for a release or
   refund event on that escrow. An `unmatched` one means the chain moved and
   core never recorded it; handle it with the
   escrow event alerts runbook (`docs/runbooks/escrow-event-alerts.md`).
5. **Decide.**

   | Intent status | Chain says | Action |
   |---|---|---|
   | `released` or `refunded` | settled the same way | Nothing to do. A later attempt succeeded. Leave the dead letter as history. |
   | `escrowed` | still funded | Safe to settle once. Find out why it failed first: for a release, check the facility's payout wallet link. A link that is not yet effective (issue #328) will fail again until it is. Then settle by hand (below). |
   | `escrowed` | already released or refunded | **Do not retry.** Money has moved, and core has no record of it. There is no endpoint that records a settlement without calling the contract, so treat this as an unmatched settlement under the escrow event alerts runbook and escalate. |
   | `failed` | — | The handler got `NotFunded` and reconciled. Confirm on chain what actually happened to the escrow, then record the outcome in the incident notes. Nothing here retries it. |
   | anything else | — | The handler would have returned without settling, so it should not have failed. Escalate with the event id. |

6. **Write down** the event id, intent id, what the chain showed and what you
   did, in the incident record.

## Retrying an event

**There is no requeue endpoint.** A dead letter cannot be replayed through the
API, and nothing in the admin UI does it. Today there are two ways to act on
one.

**Financial events: the manual settlement override.** Do this only after the
chain check above says the escrow is still funded and the intent is `escrowed`.

```bash
curl -s -X POST \
  -H "Authorization: Bearer $ADMIN_ACCESS_TOKEN" \
  -H "Idempotency-Key: $(uuidgen)" \
  "$API_BASE_URL/payments/intents/<intentId>/release"   # or /refund
```

The endpoint needs an admin with a verified email and an `Idempotency-Key`. It
refuses with `409 PAYMENT_STATE_CONFLICT` unless the intent is `escrowed`, and
a release still refuses while the payee link is not effective. It records
`payment_intent.released` / `payment_intent.refunded` with you as the actor.
It differs from the automatic path in two ways: it does not handle `NotFunded`,
so a contract error comes back as an error and the intent stays `escrowed`;
and a manual refund does not send the patient the `payment_refunded`
notification. The dead letter stays where it is. That is expected, because it
is the record of the failed automatic attempt.

**Any event: put the row back to `pending` in the database.** The worker only
claims rows with `attempts < 5`, so `attempts` has to be reset as well. The
event then gets five fresh attempts.

```sql
UPDATE "OutboxEvent"
SET status = 'pending', attempts = 0, "availableAt" = NOW(),
    "lockedAt" = NULL, "deadLetteredAt" = NULL, "lastError" = NULL
WHERE id = '<event-id>' AND status = 'dead';
```

- This is a direct database change. It goes through no endpoint and writes no
  audit row, so record who ran it and why.
- It is safe for `appointment.booked`, because of the `sourceEventId` key.
- It is pointless for `NO_HANDLER` until a handler for that type is deployed.
- For a financial event, prefer the manual override, which is audited under
  your name. Never requeue one without the chain check.

## What does not exist

- No requeue, replay or discard endpoint, and no way to acknowledge a dead
  letter. Dead letters are never pruned, so the list and the overview count
  only grow.
- No record of why a handler failed: `lastError` is a fixed code and the
  dispatcher does not log the exception.
- No alert when an event dead-letters. The overview count and this endpoint
  are the only signals.
- No handler for `consultation.message.created`.
- No endpoint that records a settlement without calling the contract.
- No switch to pause the outbox worker. It starts unconditionally from
  `src/server.ts`, so stopping it means redeploying without it (see the escrow
  event alerts runbook, "When to pause funding").
