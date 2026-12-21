Phase 8: public `GET /auth/password-policy` publishes the password rules as
`{ minLength, maxBytes, rejectsCommonPasswords: true }` from the same
constants the validator uses ([issue #509](https://github.com/DocForum/docforum-core/issues/509)).
It is unauthenticated, never returns the common-password list, and sends
`Cache-Control: public, max-age=300` as a deliberate exception to the global
`no-store` because it has no user data. Added to `backend/openapi.json` and
covered by an integration test.
