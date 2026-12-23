Module dependency graph generated from the boundary check
([issue #539](https://github.com/DocForum/docforum-core/issues/539)).
`backend/scripts/check-module-boundaries.mjs --graph` walks the same
service-level imports the existing boundary check scans and renders a
Mermaid `flowchart` to `docs/module-graph.md`, marking any cycle; `--graph
--check` fails CI if the committed file is stale (`npm run
docs:module-graph:check`). The existing violation-scanning path's behaviour
and exit code are unchanged when `--graph` is absent. The docs site syncs
and renders the graph via `vitepress-plugin-mermaid`.
