Phase 9: map Postgres `ON DELETE RESTRICT` violations (SQLSTATE 23001) to a
coded client error
([issue #503](https://github.com/DocForum/docforum-core/issues/503)).
Extracted shared `isRestrictForeignKeyError` / `isForeignKeyRefusal` helpers
into `backend/src/db/prisma-errors.ts` used by both `middleware/error-handler.ts`
and `patients/services`. `errorHandler` now maps 23001 RESTRICT refusals to
`422 INVALID_REFERENCE` with the same fixed client message and warn-level log as
`P2003`, leaving other unknown Prisma errors at `500 INTERNAL` with no schema
details leaked. Marked `ARCHITECTURE.md` §6 resolved in place.
