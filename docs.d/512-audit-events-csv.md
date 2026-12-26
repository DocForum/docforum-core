---
file: ARCHITECTURE.md
section: 4.10 Audit trail (Phase 8, issue #43)
---
**Audit CSV export (issue #512):** `GET /admin/audit-events.csv` (admin only) streams a bounded date-range export of the same rows as `GET /admin/audit-events`, with `metadata` omitted and formula-injection-safe CSV quoting. Keyset paging keeps memory flat; `from`/`to` are required and capped at 92 days. `AuditEvent` records `entityType: 'AuditEvent'` (`audit.exported`) for each successful export, and `FulfillmentRecord` (`fulfillment.receipt_confirmed`) for issue #515; the JSON and CSV endpoints share the same append-only table.
