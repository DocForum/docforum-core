Cache-Control: public, max-age and ETag for GET /specialties and GET /symptoms

## What changed

For GET /specialties and GET /symptoms (unauthenticated, public), the response now
includes `Cache-Control: public, max-age=<n>` and a strong `ETag`. When a client
sends `If-None-Match` matching the ETag, the server responds with 304. The
default `max-age` is 300 seconds (configurable via
`SPECIALTIES_SYMPTOMS_CACHE_MAX_AGE_SECONDS`), ensuring admin edits are visible
within 5 minutes. The default no-store cache control is preserved for all other
routes; routes desiring caching must explicitly opt in via `setPublicCacheHeaders`.

## Files modified

- `backend/src/middleware/security-headers.ts` — added `setPublicCacheHeaders()`
- `backend/src/config/sections/specialtiesSymptomsCache.ts` — new config section
- `backend/src/config/sections/index.ts` — added new section export
- `backend/src/modules/doctors/controllers/index.ts` — `listSpecialties` and
  `listSymptoms` now set cache headers and handle 304
- `backend/tests/integration/security-headers.test.mts` — updated tests for new
  headers and 304 behavior

## Backwards compatibility

No change to data models or API signatures. The `no-store` default is preserved;
only the two public list endpoints are affected. Authenticated routes remain
`no-store`.
