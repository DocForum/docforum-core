Phase 4: lab test catalog query validation, the catalog's move into a
database table, and admin management for both the lab test and medication
catalogs ([issue #519](https://github.com/DocForum/docforum-core/issues/519),
[issue #518](https://github.com/DocForum/docforum-core/issues/518),
[issue #517](https://github.com/DocForum/docforum-core/issues/517)).

Issue #519: `GET /lab-tests?limit=abc` previously answered 200 with an empty
list — `Number('abc')` is `NaN`, and `catalog.slice(0, NaN)` is `[]`. A new
`backend/src/modules/lab-tests/validation.ts` Zod schema (coerced `limit`
1–100, optional trimmed `q`, `.strict()` against unknown parameters) now
rejects bad input with `VALIDATION_FAILED` (400).

Issue #518: the ten-row hard-coded catalog in
`backend/src/modules/lab-tests/services/index.ts` moved into a `LabTest`
table (`backend/prisma/schema/lab-tests.prisma`), seeded with the same ten
rows by migration `20261220210000_lab_test_catalog_table_and_medication_retirement`.
`searchLabTests`/`getLabTestByCode` now query through
`backend/src/modules/lab-tests/repositories/index.ts`
(`getLabTestByCode` is async — it had no existing callers). Search stays
case-insensitive over code/name/category. `POST /admin/lab-tests`,
`PATCH /admin/lab-tests/:id` and `POST /admin/lab-tests/:id/retire` follow
the specialty catalog's admin pattern (audit events, coded 409 on a
duplicate code/name).

Issue #517: `Medication` gained a nullable `retiredAt` column in the same
migration. `POST /admin/medications`, `PATCH /admin/medications/:id` and
`POST /admin/medications/:id/retire` manage the catalog; a retired medication
disappears from `GET /medications` search but stays linked from any
`PrescriptionItem` that already referenced it (append-only — the item's own
`drugName` snapshot is never rewritten). The `(genericName, strength, form,
route)` uniqueness is enforced with a coded `MEDICATION_DUPLICATE` 409.
`backend/scripts/import-medications.mjs`'s upsert already omits `retiredAt`
from its update data, so Prisma never touches that column on a re-import —
a retired row stays retired; proven in
`backend/tests/integration/medications.test.mts` ("re-import does not
un-retire a retired row").

New audit entity types `LabTest` and `Medication`; new error codes
`LAB_TEST_DUPLICATE`, `MEDICATION_NOT_FOUND`, `MEDICATION_DUPLICATE`.
