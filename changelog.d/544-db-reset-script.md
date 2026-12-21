Phase 9: a guarded `npm run db:reset` for local development ([issue #544](https://github.com/DocForum/docforum-core/issues/544)).
`backend/scripts/db-reset.ts` refuses to run unless `DATABASE_URL` targets
`localhost`, `127.0.0.1` or the Compose `postgres` host (and never with
`NODE_ENV=production`), then runs `prisma migrate reset` and `npm run db:seed`.
The synthetic seed now prints every demo login it creates at the end. Guard
unit tests are in `backend/tests/unit/db-reset-guard.test.ts`; docs updated
in `infra/docker/README.md` and `CONTRIBUTING.md`.
