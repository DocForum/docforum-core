Phase 9: outbox dead-letter runbook
([issue #490](https://github.com/DocForum/docforum-core/issues/490)).
`docs/runbooks/outbox-dead-letters.md` explains how an event becomes `dead`,
what each `lastError` code the dispatcher writes means (`NO_HANDLER`,
`HANDLER_FAILED`, `MAX_ATTEMPTS_EXCEEDED`), how to list dead letters and read a
payload, and how a retry is done today (the audited manual
release/refund override for settlement events, or a documented `UPDATE` back to
`pending`, since there is no requeue endpoint). It puts a prominent warning on
`order.fulfilled` / `order.rejected` / `order.expired`: check the escrow on
chain before any retry, because the handler calls the contract before writing
the intent. It also records that `consultation.message.created` has no
handler, so each posted message dead-letters with `NO_HANDLER`. Cross-linked
from `backend/src/events/README.md` and `docs/runbooks/escrow-event-alerts.md`.
No code, schema or endpoint changes.
