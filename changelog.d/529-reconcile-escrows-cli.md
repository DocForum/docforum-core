Phase 5.5: unit tests for the escrow reconciliation CLI ([issue #529](https://github.com/DocForum/docforum-core/issues/529)).
`backend/scripts/reconcile-escrows.ts` now exports `runReconcileEscrows(argv,
print, deps)` with the prisma disconnect and payment service calls
injectable, so argument parsing, the no-`--confirm` dry run, adoption and
abandonment can be tested without a database. CLI behaviour is unchanged;
`backend/tests/unit/reconcile-escrows-cli.test.ts` covers each mode and
checks that output carries only ids and amounts.
