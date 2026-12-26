CI runs the test suites once per build instead of twice
([issue #455](https://github.com/DocForum/docforum-core/issues/455)). The
`backend` job used to run `npm run test`, then `npm run test:integration`,
then `npm run test:coverage` (which is both suites anyway), so every unit and
integration test executed twice and the embedded-Postgres start-up was paid
for twice. The two separate steps are gone and one step,
`Tests (unit + integration, under coverage)`, runs `npm run test:coverage`;
the coverage floors in `backend/vitest.config.mts` and the `coverage-report`
artifact upload are unchanged, and vitest still names the failing file. A
failing test still fails the build (vitest exits non-zero before the
threshold check is the only gate). Local scripts are unchanged: `npm test`
is still unit only, `npm run test:integration` still runs integration alone,
and `test:integration:payments-testnet` stays out of this job. No schema,
endpoint, dependency or production-code changes.
