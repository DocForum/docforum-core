Phase 9: query-budget tests for the admin list endpoints — `GET /admin/users`,
`GET /admin/audit-events`, `GET /referrals/admin/queue` and `GET
/admin/orders/disputes` ([issue #475](https://github.com/DocForum/docforum-core/issues/475)).
Each is measured at 1 and 50 rows. None of the four batches patient/doctor
names per row today (the referral queue and dispute queue return profile ids,
not names), so no N+1 fix was needed. No schema or endpoint changes.
