Remind the referring doctor before a pending referral's expiry deadline
([issue #534](https://github.com/DocForum/docforum-core/issues/534)).
`REFERRAL_EXPIRY_REMINDER_DAYS` (default 3) controls how far ahead of the
TTL deadline the sweep job sends one `referral_updated` notification. The
new `Referral.expiryReminderSentAt` column is set by a conditional UPDATE
that only matches a still-pending, not-yet-reminded referral, so two
overlapping job runs can send at most one reminder; the cancel/no-show
cascade clears the column whenever a referral returns to `pending`, so a
fresh pending period earns its own reminder. Migration:
`20261220000000_534_referral_expiry_reminder`.
