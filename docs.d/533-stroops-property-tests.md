---
file: ROADMAP.md
after: "Fixed-seed property tests for slot generation and appointment/payment state machines, with an expanded nightly run. Tracked as [issue #120]"
---
- [x] Fixed-seed `fast-check` property tests for the smallest-unit amount gate: `parseStroopsAmount` (`backend/src/utils/stroops.ts`) accepts every digit string/number/bigint in `[1, i128::MAX]` and rejects sign/decimal/exponent/whitespace/out-of-range/unsafe-integer inputs with `INVALID_AMOUNT`; `formatSmallestUnit` (`backend/src/utils/csv.ts`) round-trips against a BigInt-only oracle (no floats) at 7 decimals and other scales. `backend/tests/unit/stroops.property.test.ts`, added to `npm run test:properties`. Tracked as [issue #533](https://github.com/DocForum/docforum-core/issues/533).
