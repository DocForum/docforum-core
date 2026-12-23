---
file: ROADMAP.md
section: Phase 5 — Facilities & fulfillment
---
- [x] **Search eligible facilities by name.** Tracked as [issue #526](https://github.com/DocForum/docforum-core/issues/526) — **Done**. `GET /facilities/eligible?q=` matches the facility name case-insensitively (trimmed, 2–100 chars; `400` when shorter), backed by a new trigram GIN index on `FacilityProfile.name`, and combines with every existing filter (`type`, `capabilityType`, `near`, `sort`). Capability matching stays fail closed — a name match never makes an ineligible facility appear. See `backend/tests/integration/facility-distance.test.mts`.
