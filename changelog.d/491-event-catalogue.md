Phase 9: domain-event catalogue in `backend/src/events/README.md`
([issue #491](https://github.com/DocForum/docforum-core/issues/491)). A table
lists every event type with its producing module and function, payload field
names, handler and what it does, and whether and how the handler is
idempotent. It shows that `consultation.message.created` has no registered
handler and is dead-lettered with `NO_HANDLER`; fixing that is separate.
`backend/tests/unit/events-readme.test.ts` fails when an event type in
`eventPayloadSchemas` has no row, or a row names a type that no longer exists.
The README states the rule for new events: schema, handler and catalogue row
in the same PR. No code, schema or endpoint changes.
