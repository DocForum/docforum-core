Docs site: "Edit this page" links on every synced page
([issue #537](https://github.com/DocForum/docforum-core/issues/537)).
`docs/site/scripts/sync-docs.mjs` now writes `docs/site/.vitepress/edit-links.json`,
mapping each synced page to its real source file's GitHub edit URL on that
repo's default branch, for both local (`docforum-core`) and remote
(`docforum-web`, `docforum-escrow`) sources. `config.ts` wires this into
`themeConfig.editLink`; pages with no entry — the generated API reference
and error-catalogue pages, which have no editable repo source — get no edit
link, via `transformPageData` setting `frontmatter.editLink = false`
instead of guessing. The manifest is gitignored, same as every other
synced file. Verified with `npm run build` in `docs/site`; sample links in
the PR description.
