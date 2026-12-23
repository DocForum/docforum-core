---
file: ARCHITECTURE.md
section: 3. Module boundaries (backend)
---
A generated Mermaid diagram of these same service-level dependencies, with
any cycle highlighted, lives at [`docs/module-graph.md`](docs/module-graph.md)
(issue #539) — regenerate it with `npm run docs:module-graph` in `backend/`
after changing which module calls which other module's service; CI fails if
the committed page is stale.
