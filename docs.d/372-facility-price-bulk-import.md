---
file: docs/api/README.md
after: "| `POST /facilities/me/prices` | facility (verified email) |"
---
| `POST /facilities/me/prices/bulk` | facility (verified email) | `text/csv` body (or JSON `{ csv }`) with header `catalogItemCode,asset,amount,effectiveFrom`; optional `?dryRun=true` | Bulk price-list import (issue #372). Row cap 500, size limit 256 KB. Every row uses the single-price validation rules; validation failures return `400 VALIDATION_FAILED` with `details.errors: [{ row, message }]` and write nothing. Valid rows are inserted all-or-nothing in one transaction with one `facility_price.bulk_imported` audit event; `dryRun=true` validates without writing (`200`) and a real import returns `201` with `{ dryRun, rowCount, prices }`. `409` on an `effectiveFrom` that already exists for the same item/asset. |
