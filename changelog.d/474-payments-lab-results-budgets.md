Phase 9: query-budget tests for `GET /payments/mine`, `GET
/payments/facility/ledger` and `GET /lab-results/unacknowledged`
([issue #474](https://github.com/DocForum/docforum-core/issues/474)).
Each is measured at 1 and 50 rows; none had an N+1 to fix. The ledger CSV
route is intentionally excluded (it streams). No schema or endpoint changes.
