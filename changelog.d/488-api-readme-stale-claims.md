Docs: remove stale claims from `docs/api/README.md`
([issue #488](https://github.com/DocForum/docforum-core/issues/488)). The
"Not yet implemented" section no longer says `patients`/`prescriptions` have
no routes — both do (`/patients/me` and friends; `GET /prescriptions/:id`,
newly documented via a `docs.d/` fragment). The "OpenAPI specification"
section now says what `backend/scripts/gen-openapi.mjs` actually does — it
only builds `backend/openapi.json`, and does not generate anything into
`packages/api-client/`, whose types and client are hand-maintained. The
intro's "No OpenAPI spec yet" line is also corrected. No code changes.
