---
file: docs/api/README.md
section: OpenAPI specification
---
Route coverage is enforced in CI by [`backend/tests/unit/openapi-route-coverage.test.ts`](../../backend/tests/unit/openapi-route-coverage.test.ts) (issue #460), which walks the Express router stack of `createApp()` and checks every mounted `METHOD /path` (normalised to `{param}` form) against `backend/openapi.json`. Pre-existing undocumented routes are listed in the shrink-only allowlist [`backend/tests/unit/openapi-route-baseline.json`](../../backend/tests/unit/openapi-route-baseline.json). Any new route missing from `backend/openapi.json` fails the test; when you document a previously listed route in `backend/openapi.json` (or remove it from the app), delete its line from `openapi-route-baseline.json` in the same PR so the baseline only shrinks.
