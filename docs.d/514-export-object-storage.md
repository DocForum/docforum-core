---
file: ARCHITECTURE.md
section: 4.11 Patient data export (Phase 8, issue #40)
---
**Object-storage bundles (issue #514):** `PatientExport` gains nullable `bundle_object_key` and `bundle_content_type`. When object storage is configured (`OBJECT_STORAGE_DRIVER=s3` or `memory`), generation writes the complete JSON bundle to a server-generated private key (`patient-exports/<exportId>/<attempt>.json`, `application/json`) and stores only the key, content type and `size_bytes` on the row (`chunk_count` stays null); the key is never returned to a client. `GET /patients/me/export/:id/download` checks ownership and expiry first, then streams the object. `expireExports` deletes the object after the row transitions to `expired`, and failed, superseded or stale attempts delete an uploaded object immediately. When `OBJECT_STORAGE_DRIVER=none`, the existing `PatientExportChunk` path remains the fallback and `bundle_object_key` is null.
