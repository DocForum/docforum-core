Add an admin overview section for referrals pending too long
([issue #506](https://github.com/DocForum/docforum-core/issues/506)).
`GET /admin/overview` now reports how many `pending` referrals have not changed
for longer than `REFERRAL_PENDING_STALE_DAYS` (default 5, kept below
`REFERRAL_PENDING_TTL_DAYS`) and the age of the oldest one, measured from
`updatedAt` just like the expiry sweep. The section drills down to the pending
admin referral queue. Counts and ages only; no schema change.
