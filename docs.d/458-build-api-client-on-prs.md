---
file: ROADMAP.md
section: Phase 9 — Deploy & CI
---
- [x] Build and typecheck `packages/api-client` on pull requests ([issue #458](https://github.com/DocForum/docforum-core/issues/458)): `.github/workflows/build-api-client.yml` runs `npm ci` and `npm run build` when a PR touches the client sources, `backend/openapi.json`, or the workflow itself. Actions are SHA-pinned and the token is `contents: read`. The check is named `API client (build + typecheck)` so it can be required independently of the backend job.
