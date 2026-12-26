Phase 9: round-trip and malformed-cursor rejection tests for all eight keyset
cursor decoders ([issue #550](https://github.com/DocForum/docforum-core/issues/550)).
Exported the private cursor codecs in `users`, `notifications`, `consultations`,
`referrals`, and `payments` and added `backend/tests/unit/cursor-codecs.test.ts`.
