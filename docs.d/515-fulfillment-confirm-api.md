---
file: docs/api/README.md
after: "| `GET /pharmacy-orders/fulfillments/:id` |"
---
| `POST /pharmacy-orders/fulfillments/:id/confirm-receipt` | patient (own order) or active guardian; `403` for other roles | — | Issue #515 (ADR 0019 Phase B part 1). Confirms receipt of a `fulfilled` record once via a conditional UPDATE and sets `confirmedAt`; writes a `FulfillmentRecord` audit event (`fulfillment.receipt_confirmed`, `fulfilled` → `confirmed`, `metadata.confirmationSource = 'patient'`) in the same transaction. `409 FULFILLMENT_NOT_FULFILLED` before fulfilment, `409 FULFILLMENT_ALREADY_CONFIRMED` on a repeat, `409 FULFILLMENT_CONFIRMATION_WINDOW_ELAPSED` after `ORDER_CONFIRMATION_WINDOW_HOURS`; non-owners get `404`. The expiry job auto-confirms after the window (`confirmationSource: 'timeout'`). |
