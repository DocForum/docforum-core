Phase 6: `consultation.message.created` now has a registered handler
([issue #446](https://github.com/DocForum/docforum-core/issues/446)). Posting a
thread message notifies the other participant with the new `consultation_message`
type (payload `{ consultationId, messageId }`, PHI-free template) and
`sourceEventId`; a dependent recipient with no login is skipped. Events no
longer dead-letter as `NO_HANDLER`, and a unit test fails if any key of
`eventPayloadSchemas` lacks a handler. Existing dead-lettered rows of this type
can be ignored (the recipient was already not notified; requeueing is optional).
