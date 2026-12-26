---
file: docs/api/README.md
section: Payments (`/payments`) — `backend/src/modules/payments`
---
Issue #368: payment responses (`GET /payments/mine`, `GET /payments/facility/ledger`, `GET /payments/intents/:id`, the owner-scoped intent read, prepare/submit/fund/release/refund responses, the admin intent list and the issued-order response's embedded `paymentIntent`) now include `amountDecimal` next to the smallest-unit `amount`. It is the exact decimal string for the row's `assetCode` at that asset's configured `decimals` (never a `Number`; trailing zeros kept to full scale), or `null` when the asset is no longer in this environment's allowlist. `amount` is unchanged. Facility ledger totals gain `escrowedDecimal`/`releasedDecimal`/`refundedDecimal`.
