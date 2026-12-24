CORS preflight max-age caching

## What changed

Added `CORS_PREFLIGHT_MAX_AGE_SECONDS` setting (default 600) that is passed as
the `maxAge` option to the CORS middleware. This enables browsers to cache preflight
responses from allowed origins for the configured duration, reducing OPTIONS round
trips for API calls that trigger preflights (e.g., JSON requests with
Authorization headers from another origin).

The default value of 600 seconds (10 minutes) is well below the Chromium cap of
7200 seconds. The setting is configurable via the `CORS_PREFLIGHT_MAX_AGE_SECONDS`
env var; set to `0` to disable preflight caching entirely.

## Files modified

- `backend/src/config/sections/corsOrigins.ts` — added `corsPreflightMaxAgeSeconds`
- `backend/src/app.ts` — passed `maxAge` to `cors()` middleware
- `backend/.env.example` — added `CORS_PREFLIGHT_MAX_AGE_SECONDS=600`
- `backend/tests/integration/security-headers.test.mts` — added tests for
  `Access-Control-Max-Age` on allowed and disallowed origins

## Backwards compatibility

The origin allowlist is unchanged. Preflight responses from disallowed origins
still have no `Access-Control-Max-Age` header. The default 600s provides immediate
benefit without requiring configuration changes.
