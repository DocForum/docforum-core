Phase 9: cancel superseded PR runs and cache embedded Postgres downloads
(closes #362). `.github/workflows/ci.yml` adds a `concurrency` group keyed on
workflow + ref with `cancel-in-progress` only for pull requests, so pushes to
`main` still run to completion. The embedded Postgres npm download cache is
keyed on the `backend/package-lock.json` hash. No schema or endpoint changes.
