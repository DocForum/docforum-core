---
file: ROADMAP.md
section: Phase 5 — Facilities & fulfillment
---
- [x] **Urgent lab orders first in the facility queue.** Tracked as [issue #525](https://github.com/DocForum/docforum-core/issues/525) — **Done.** `GET /pharmacy-orders/facility/queue` orders not-yet-completed records urgent-first, then `createdAt`, then `id`, reading `LabOrder.urgency` through the existing relation in the same query (no per-row lookup); completed records sort after all active ones. See `changelog.d/525-facility-queue-urgent-first.md`.
