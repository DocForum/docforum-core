---
file: docs/api/README.md
after: "| `GET /payments/facility/ledger.csv` | facility |"
---
| `GET /payments/facility/ledger/summary` | facility | `from`, `to` | Issue #528. Monthly totals per asset and status (`escrowed`, `released`, `refunded`) for the caller's facility, computed by one grouped SQL query. Month buckets are UTC calendar months; `from`/`to` are inclusive ISO-8601 dates or date-times and default to the last 12 UTC months. Each status total is `{ smallestUnit, decimal }` (exact decimal strings, never floating point). A range longer than 24 UTC calendar months is rejected with `400`. |
