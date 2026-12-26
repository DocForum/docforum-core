---
file: ARCHITECTURE.md
after: "facility/pharmacy side owns."
---
Issue #517 adds a nullable `retired_at` to `Medication`. A retired row
disappears from `GET /medications` search (the repository's raw query adds
`retired_at IS NULL`) but is never deleted: existing `PrescriptionItem` rows
keep their FK and their own `drug_name` snapshot, both untouched by
retirement. `backend/scripts/import-medications.mjs`'s upsert `update` data
never names `retired_at`, so Prisma leaves it exactly as an admin set it —
a re-import cannot silently un-retire a row. Admin create/update/retire
(`POST/PATCH /admin/medications...`) follow the specialty catalog's shape
(§4.15) and are audited (`entity_type: 'Medication'`), enforcing the
`(generic_name, strength, form, route)` uniqueness as a coded 409 rather
than a raw constraint error.

### Lab test catalog (Phase 4, issues #70, #518)
```
LabTest                              # reference data, not clinical advice
  id, code (unique), name, specimen_type (nullable), category (nullable)
  retired_at (nullable), created_at, updated_at
```
Moved off the hard-coded array behind `GET /lab-tests` (issue #70) into this
table (issue #518), migration `20261220210000_lab_test_catalog_table_and_medication_retirement`
seeding the same ten rows. Search stays case-insensitive over
code/name/category and excludes retired rows; `getLabTestByCode` is async now
that it reads the table. Admin create/update/retire
(`POST/PATCH /admin/lab-tests...`) mirror the specialty catalog's pattern
(§4.15) and are audited (`entity_type: 'LabTest'`), with a coded 409 on a
duplicate code or name. The model lives in its own
`prisma/schema/lab-tests.prisma` (not folded into `prescriptions-labs.prisma`,
which is append-only order data — this is admin-managed reference data, a
different lifecycle).
