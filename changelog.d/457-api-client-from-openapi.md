Phase 9: generate `@docforum/api-client` types from the OpenAPI contract
([issue #457](https://github.com/DocForum/docforum-core/issues/457)).
`packages/api-client/scripts/generate.mjs` writes `src/types.ts` from
`backend/openapi.json` with openapi-typescript, so the published client covers
every path in the spec instead of the four hand-written ones, and CI
regenerates it and fails on drift. `src/client.ts` is now a thin typed fetch
wrapper (`DocForumClient.request(method, path, options)`). The generator
normalises the spec's remaining Express `:param` path templates to `{param}`
on input only — the spec-side fix is
[issue #581](https://github.com/DocForum/docforum-core/issues/581). Breaking
for consumers of the package: the named methods (`health`, `signup`, `login`,
`getDoctors`, `getSpecialties`) are replaced by `request`, and `types.ts` is
tool-generated rather than hand-maintained.
