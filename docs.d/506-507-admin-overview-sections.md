---
file: docs/api/README.md
section: Admin account directory (Phase 8, issue #275)
---
`GET /admin/overview` returns queue sections with counts and oldest-item ages.
Sections include `doctor-verification`, `referrals-pending-too-long` (pending
referrals whose `updatedAt` is older than `REFERRAL_PENDING_STALE_DAYS`,
default 5, drilled down to `/admin/referrals?status=pending`) and
`open-order-disputes` (disputes with status `pending`, drilled down to
`/admin/disputes`). Queue sections contain counts and ages only, never
patient, order or referral identifiers.
