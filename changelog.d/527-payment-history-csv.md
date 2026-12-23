CSV download of a patient's own payment history
([issue #527](https://github.com/DocForum/docforum-core/issues/527)).
`GET /payments/mine.csv` streams the same ownership-scoped rows as
`GET /payments/mine`, with the same `status`/`from`/`to` filters, following
the facility ledger CSV's streaming/`Content-Disposition` pattern
(`backend/src/modules/payments/services/ledger-csv.ts`). Columns: date,
status, decimal amount, asset, order type, order id, facility name, and the
on-chain transaction hash when present — no clinical detail. Registered
before `/mine` so the literal `.csv` suffix is never shadowed by a
param-style route. Matches `/payments/mine`'s existing scope: no guardian
`patientProfileId` support, since the JSON endpoint it mirrors has none.
