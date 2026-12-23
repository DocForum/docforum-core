Phase 9: `npm run check` for the fast CI gates
([issue #485](https://github.com/DocForum/docforum-core/issues/485)).
`backend/scripts/check-fast.mjs` runs the fast, offline gates from
`.github/workflows/ci.yml`'s `backend` job, in CI's order, stopping at the
first failure and naming it: backup-file/ADR/section-numbering checks,
Prisma client generation, the i18n/error/notification-catalogue checks,
`check:env`, OpenAPI regeneration + drift check, the access-matrix staleness
check, typecheck, lint, the (self-contained, embedded-Postgres) migration
drift check, Prisma validate/format, and the module-boundary check. It
leaves out `npm run audit:prod` (network) and the test/coverage suites
(slow) and says so in its output. CI still calls each gate individually, so
its log is unchanged. Documented in `CONTRIBUTING.md`.
