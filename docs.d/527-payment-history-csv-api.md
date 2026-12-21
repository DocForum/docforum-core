---
file: docs/api/README.md
after: "| `GET /payments/facility/ledger.csv` | facility |"
---
| `GET /payments/mine.csv` | patient | `status`, `from`, `to` | Issue #527. The patient's own payment history, same ownership scope and filters as `GET /payments/mine`, as a streamed `text/csv` download (`attachment; filename="payment-history.csv"`). Columns: `date,status,amount,asset,order_type,order_id,facility_name,transaction_hash`. `amount` is the decimal amount (via the asset's configured decimals); no clinical detail (drug name, diagnosis) appears on any row. Cells starting with `=`, `+`, `-`, `@`, tab or CR are prefixed with `'` (formula-injection guard). `limit`/`cursor` are rejected (`400`): the export covers every matching row. Registered before `/mine` so the literal `.csv` suffix is never shadowed by a param-style route.
