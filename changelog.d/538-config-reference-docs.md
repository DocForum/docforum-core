[Phase 9] Generated configuration reference
([issue #538](https://github.com/DocForum/docforum-core/issues/538)).
`backend/scripts/gen-config-reference.mjs` produces `docs/configuration.md`
from `backend/.env.example` (names, defaults, descriptions) plus a curated
map of which `src/config/sections/*.ts` file each variable belongs to: one
table per section with variable, default, an inferred unit, whether
production requires it (a textual heuristic over `requireEnv`/production-
gated `throw`s — documented as a starting point, not a guarantee), and a
description. No secret value, even a committed placeholder like `changeme`,
is ever printed — a secret-looking variable name shows `(secret — see
.env.example)` instead. `npm run docs:config-reference` regenerates the
page; `npm run docs:config-reference:check` is wired into CI and
`npm run check` and fails the build when the page is stale. Two small
`.env.example` ordering fixes (a misplaced comment block, a missing
separator) so the generator attributes descriptions correctly.
