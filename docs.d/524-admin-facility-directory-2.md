---
file: ROADMAP.md
section: Phase 5 — Facilities & fulfillment
---
- [x] **Admin directory of facilities with search and filters.** Tracked as [issue #524](https://github.com/DocForum/docforum-core/issues/524) — **Done.** `GET /admin/facilities` (admin-only), filters `type`/`capabilityType`/`detail`/`q`/`hasLocation`/`active`, keyset pagination; deactivation is resolved through `usersService.getAccountStatusesByIds` (batch call), never by reading `User` from this module. See `docs.d/524-admin-facility-directory.md` and `changelog.d/524-admin-facility-directory.md`.
