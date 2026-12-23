Integration tests for the medication importer against committed fixture
files ([issue #532](https://github.com/DocForum/docforum-core/issues/532)).
`backend/scripts/import-medications.mjs` now exports a callable `main(argv)`
(CLI behaviour unchanged — still exits non-zero on a structural failure, and
still skips-and-counts a malformed row rather than hard-failing the run) so
`backend/tests/integration/medication-import.test.mts` can drive it
in-process against embedded Postgres, never the openFDA network path. Covers
a fresh insert, an in-place update on a changed strength (no duplicate),
`--dry-run` writing nothing, a malformed row being skipped, and a renamed
medication never rewriting an already-issued `PrescriptionItem.drugName`
snapshot.
