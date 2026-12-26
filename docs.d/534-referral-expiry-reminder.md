---
file: ROADMAP.md
section: Phase 6 — Notifications
---
- [x] Remind the referring doctor before a pending referral's expiry deadline. `REFERRAL_EXPIRY_REMINDER_DAYS` (default 3) controls the window; the sweep job sends at most one `referral_updated` notification per pending period, recorded via a conditional UPDATE on the new `Referral.expiryReminderSentAt` column so two job runs can't double-remind, and the marker resets whenever the cancel/no-show cascade returns a referral to `pending`. Tracked as [issue #534](https://github.com/DocForum/docforum-core/issues/534).
