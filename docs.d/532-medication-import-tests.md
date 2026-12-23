---
file: ROADMAP.md
after: "(High, 200 pts) — **Done**. The catalog is a picker, not an interaction"
---
- [x] Integration tests for `backend/scripts/import-medications.mjs` against committed fixture files (`backend/tests/fixtures/medications/`), never the openFDA network path: a fresh `--file` import inserts well-formed rows; re-running against a changed-strength fixture updates the catalog row in place, no duplicate; `--dry-run` writes nothing; a row missing the generic name or form is skipped and counted, matching the script's own documented behaviour; re-importing a renamed medication never rewrites an already-issued `PrescriptionItem.drugName` snapshot. The script now exports a callable `main(argv)` (CLI behaviour unchanged) so the tests can drive it in-process. `backend/tests/integration/medication-import.test.mts`. Tracked as [issue #532](https://github.com/DocForum/docforum-core/issues/532).
