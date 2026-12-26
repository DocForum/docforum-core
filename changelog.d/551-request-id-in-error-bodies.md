Phase 9: every error response body now carries `requestId`, the same id as
the `X-Request-Id` response header ([issue #551](https://github.com/DocForum/docforum-core/issues/551)).
Covers every branch of `errorHandler` (HttpError, Zod, body-parser, Prisma-mapped,
internal) and the `apiRateLimit` 429 body. The id always comes from
`req.requestId`, set by the existing validated/minted request-id middleware —
never an unvalidated header value. Added a new `components.schemas.Error` to
`backend/openapi.json` (none existed before) and updated the error-envelope
description in `docs/api/README.md` in place.
