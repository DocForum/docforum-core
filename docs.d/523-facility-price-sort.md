---
file: ROADMAP.md
section: Phase 5 — Facilities & fulfillment
---
- [x] **Sort eligible facilities by price.** Tracked as [issue #523](https://github.com/DocForum/docforum-core/issues/523) — **Done**. `GET /facilities/eligible?sort=price` (default stays `distance`, issue #74's existing behavior) orders by the price in force for `catalogItemCode`/`asset` ascending, price-on-request facilities last, ties broken by distance then id — resolved and ordered in the same DB query (a `LEFT JOIN LATERAL` mirroring `selectCurrentPrice`), so `limit` returns the cheapest N rather than the nearest N re-sorted in memory. `sort=price` without `catalogItemCode` is `400`. See `backend/tests/integration/facility-prices.test.mts`.
