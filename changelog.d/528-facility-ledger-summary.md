Phase 5.5: monthly totals in the facility payout ledger ([issue #528](https://github.com/DocForum/docforum-core/issues/528)).
`GET /payments/facility/ledger/summary?from=&to=` returns per-UTC-month,
per-asset totals grouped by status (`escrowed`, `released`, `refunded`) as
smallest-unit and decimal strings, computed by one grouped SQL query
(`date_trunc('month', ...)` in UTC). The range defaults to the last 12 UTC
months and is capped at 24 UTC calendar months. Facility-scoped like the
ledger. A `docs.d/` fragment adds the API row.
