Phase 9: query-budget tests for `GET /referrals/created`, `GET
/appointments/waitlist/list` and `GET /follow-ups/mine`
([issue #473](https://github.com/DocForum/docforum-core/issues/473)).
Each is measured at 1 and 50 rows in `backend/tests/integration/query-budgets.test.mts`;
none had an N+1 — all three were already a profile lookup plus one list
query, with no per-row joins. No schema or endpoint changes.
