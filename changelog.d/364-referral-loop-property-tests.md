Property-based tests for referral loop detection (closes #364).
`backend/tests/unit/referral-loop.property.test.ts` adds fixed-seed fast-check
suites for hop-limit rejection, no-repeat clean chains, repeat flagging with
the matching hop in the reason, and null-specialty handling. Added to
`npm run test:properties` (nightly run). No schema or endpoint changes.
