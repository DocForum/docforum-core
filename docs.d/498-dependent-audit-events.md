---
file: ARCHITECTURE.md
section: 4.10 Audit trail (Phase 8, issue #43)
---
- `dependent.updated`: version → next version (issue #498 — active guardian correcting a dependent `PatientProfile`; `metadata.fieldsChanged` names changed fields only, never old or new personal values).
- `dependent.deleted`: `active → deleted` (issue #499 — active guardian deleting an empty dependent `PatientProfile`; `metadata.guardianshipId` only).
