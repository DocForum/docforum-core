Phase 3: configurable referral no-show expiry threshold
([issue #501](https://github.com/DocForum/docforum-core/issues/501)).
Added `REFERRAL_NO_SHOW_EXPIRY_THRESHOLD` (positive integer, default 2) to
`backend/src/config/sections/referrals.ts` and `backend/.env.example`, removed
the hardcoded `NO_SHOW_EXPIRY_THRESHOLD` constant from
`referrals/services/index.ts`, and parameterised
`backend/tests/integration/referral-cascade.test.mts` across thresholds 1, 2
and 3. No schema or endpoint changes.
