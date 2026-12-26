---
file: docs/api/README.md
after: "row is written. The snapshot is never re-derived from the catalog afterwards."
---
### Admin medication catalog management (issue #517)

| Method & path | Auth | Body | Notes |
|---|---|---|---|
| `POST /admin/medications` | admin | `{ genericName, strength, form, route, externalCode? }` | Creates a catalog row. `409 MEDICATION_DUPLICATE` if the `(genericName, strength, form, route)` tuple already exists. Audited (`medication.created`). |
| `PATCH /admin/medications/:id` | admin | any of `{ genericName, strength, form, route, externalCode }` | Edits a catalog row. `409 MEDICATION_DUPLICATE` if the edit collides with another row's tuple; `404 MEDICATION_NOT_FOUND` for an unknown id. Audited (`medication.updated`). Never rewrites an already-issued `PrescriptionItem`'s snapshotted `drugName`. |
| `POST /admin/medications/:id/retire` | admin | — | Sets `retiredAt`. A retired medication disappears from `GET /medications` search, but stays linked from existing `PrescriptionItem` rows. Re-running `backend/scripts/import-medications.mjs` does not un-retire a row (its upsert never writes `retiredAt`). Audited (`medication.retired`). |

## Lab tests (`/lab-tests`) — `backend/src/modules/lab-tests`

Issue #70's catalog moved from a hard-coded array into a `LabTest` table
(issue #518); `GET /lab-tests` query validation hardened in issue #519.

| Method & path | Auth | Body/Query | Notes |
|---|---|---|---|
| `GET /lab-tests?q=&limit=` | access token, any role | query: `q` (optional, trimmed, max 100), `limit` (1–100, default 20) | `200 { labTests: [{ code, name, specimenType, category }] }`, case-insensitive over code/name/category, retired rows excluded. Non-numeric/out-of-range `limit` or an unknown query parameter: `400 VALIDATION_FAILED` (previously a non-numeric `limit` silently returned an empty list). |
| `GET /admin/lab-tests` | admin | — | Every lab test, including retired. |
| `POST /admin/lab-tests` | admin | `{ code, name, specimenType?, category? }` | Creates a catalog row. `409 LAB_TEST_DUPLICATE` if the code or name already exists. Audited (`lab_test.created`). |
| `PATCH /admin/lab-tests/:id` | admin | any of `{ name, specimenType, category }` | Edits a catalog row. `404 LAB_TEST_NOT_FOUND` for an unknown id. Audited (`lab_test.updated`). |
| `POST /admin/lab-tests/:id/retire` | admin | — | Sets `retiredAt`; the row disappears from `GET /lab-tests` search but stays in the admin listing. Audited (`lab_test.retired`). |
