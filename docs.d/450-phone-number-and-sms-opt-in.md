---
file: ROADMAP.md
section: Phase 6 — Notifications
---
- [x] Phone number and SMS opt-in ([issue #450](https://github.com/DocForum/docforum-core/issues/450)): authenticated `GET`/`PATCH /auth/phone` (E.164, `If-Match`) plus `POST /notifications/sms/opt-in` and `POST /notifications/sms/opt-out` for the caller's current number. Changing or clearing the number opts the old number out; the new number starts not opted in. SMS ownership verification is a follow-up.
