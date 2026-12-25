Phase 6: the referring doctor is notified when a patient accepts or declines a
referral ([issue #443](https://github.com/DocForum/docforum-core/issues/443)).
`acceptReferral` and `declineReferral` publish a `referral.responded` event in
their transaction after the conditional status update succeeds, and the new
handler sends `referral_updated` with `sourceEventId` for idempotency. A
request that loses the accept race rolls back and notifies nobody; the decline
reason stays out of the notification payload. Withdrawals and admin
cancellations are unchanged.
