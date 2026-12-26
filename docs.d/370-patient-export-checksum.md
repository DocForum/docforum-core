---
file: docs/api/README.md
section: Data export — right of access (Phase 8, issue #40)
---
Issue #370: the export status object now also returns `sha256`, the lowercase hex SHA-256 of the bundle bytes, non-null only while `ready` (legacy exports generated before the field existed return `null`). `GET /patients/me/export/:id/download` sends `Digest: sha-256=<hex>` when the checksum is known and omits the header for legacy exports. `Content-Length` is already the stored `sizeBytes`. The checksum is computed incrementally over the bytes served — the bundle is never buffered in memory. The `payments` bundle section is now version 3 (adds `amountDecimal`, issue #368).
