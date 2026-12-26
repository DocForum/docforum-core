---
file: ROADMAP.md
section: Phase 9 — Deploy & CI
---
- [x] **Generated configuration reference for every environment variable.** Tracked as [issue #538](https://github.com/DocForum/docforum-core/issues/538) — **Done**. `backend/scripts/gen-config-reference.mjs` generates `docs/configuration.md` — one table per config section (variable, default, inferred unit, whether production requires it, description) — sourced from `backend/.env.example` (kept current by `check:env`, issue #344) for names/defaults/descriptions and a curated section-grouping map for which of the ~40 `src/config/sections/*.ts` files each belongs to. No secret value, even a committed placeholder, is ever printed. `npm run docs:config-reference` regenerates it; `npm run docs:config-reference:check` (wired into CI and `npm run check`) fails the build when the page is stale.
