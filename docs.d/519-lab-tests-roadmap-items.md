---
file: ROADMAP.md
section: Phase 4 — Orders: prescriptions & lab orders
---
- [x] `GET /lab-tests` query validation: a non-numeric or out-of-range `limit`, or an unknown query parameter, is now a `400 VALIDATION_FAILED` instead of a silent empty `200` (`backend/src/modules/lab-tests/validation.ts`). Tracked as [issue #519](https://github.com/DocForum/docforum-core/issues/519).
- [x] Lab test catalog moved from a hard-coded array into a `LabTest` table, with admin create/update/retire routes mirroring the specialty catalog. Tracked as [issue #518](https://github.com/DocForum/docforum-core/issues/518).
- [x] Admin management of the medication catalog (`POST/PATCH /admin/medications...`, `retiredAt`); the importer's upsert never un-retires a row. Tracked as [issue #517](https://github.com/DocForum/docforum-core/issues/517).
