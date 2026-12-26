---
file: docs/api/README.md
section: Data export — right of access (Phase 8, issue #40)
---
Issue #514: with object storage configured, the bundle is stored under a server-generated private key and `GET /patients/me/export/:id/download` streams it from storage after the ownership and expiry checks; the object key is never exposed in the status object. With `OBJECT_STORAGE_DRIVER=none`, the bundle remains in `PatientExportChunk` rows as a fallback. Expired exports delete the stored object (or chunks) during cleanup.
