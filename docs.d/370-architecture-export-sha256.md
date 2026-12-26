---
file: ARCHITECTURE.md
section: 4.11 Patient data export (Phase 8, issue #40)
---
Issue #370 adds `sha256` (nullable text, lowercase hex) to `PatientExport`: the
SHA-256 of the stored bundle bytes, computed incrementally by `ChunkWriter` as
chunks are generated, cleared when a new attempt claims the job, and written on
the `ready` transition. Exports generated before the field existed keep `null`.
