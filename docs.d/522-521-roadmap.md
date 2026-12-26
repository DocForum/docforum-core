---
file: ROADMAP.md
section: Phase 5 — Facilities & fulfillment
---
- [x] **Public contact phone number on facility profiles.** Tracked as [issue #522](https://github.com/DocForum/docforum-core/issues/522) — **Done**. Optional E.164 `contactPhone` on `FacilityProfile`, editable through `PATCH /facilities/me` and admin creation, normalised/validated, returned by `GET /facilities/me` and `GET /facilities/eligible`.
- [x] **Facility accessibility details in eligible-facility results.** Tracked as [issue #521](https://github.com/DocForum/docforum-core/issues/521) — **Done**. Four tri-state (`true`\|`false`\|`null`) accessibility attributes on `FacilityProfile`, self-service editable, returned by `GET /facilities/me` and `GET /facilities/eligible`, filterable via `?accessible=stepFree,...`.
