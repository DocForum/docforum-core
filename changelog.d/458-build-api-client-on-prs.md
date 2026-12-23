Phase 9: pull requests that touch `packages/api-client` or
`backend/openapi.json` now build and typecheck the API client
([issue #458](https://github.com/DocForum/docforum-core/issues/458)).
`.github/workflows/build-api-client.yml` installs with `npm ci` from the
lockfile added for the release workflow, pins Actions to commit SHAs, and
uses `permissions: contents: read`. The job name is
`API client (build + typecheck)` so it can be marked required later. A PR
that only changes the workflow file still runs the job.
