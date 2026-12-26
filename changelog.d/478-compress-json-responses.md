JSON response compression

## What changed

Added response compression for JSON responses above a configurable threshold (default
1024 bytes). Compression uses gzip and brotli (if supported by the client). The
feature is opt-in via `COMPRESSION_ENABLED=1` (default: enabled) and can be disabled
when an upstream proxy (e.g. Nginx, Render) already compresses responses.

Excluded from compression:
- `text/event-stream` responses (the notification stream, which sets
  `Cache-Control: no-transform`)
- Responses that already set `Content-Encoding`

Compression middleware is placed after security headers and request deadline
middleware, so those still apply to all responses.

## Files modified

- `backend/package.json` — added `compression` and `@types/compression` dependencies
- `backend/src/config/sections/server.ts` — added `compression` config (`enabled`,
  `threshold`)
- `backend/src/app.ts` — added compression middleware import and registration
- `backend/.env.example` — added `COMPRESSION_ENABLED=1` and
  `COMPRESSION_THRESHOLD_BYTES=1024`
- `backend/tests/integration/notification-stream.test.mts` — added tests verifying
  SSE stream has no `Content-Encoding`, large JSON responses get `gzip`, small
  responses are not compressed

## Backwards compatibility

No data model or API changes. Responses below the threshold are unchanged. Responses
already compressed or with `Content-Encoding` set are not re-compressed. The feature
can be disabled by setting `COMPRESSION_ENABLED=0`.
