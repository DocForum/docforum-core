Fixed-seed property tests for the smallest-unit amount gate
([issue #533](https://github.com/DocForum/docforum-core/issues/533)).
`backend/tests/unit/stroops.property.test.ts` uses `fast-check` to exercise
`parseStroopsAmount` and `formatSmallestUnit` against random inputs, with a
BigInt-only oracle (never a float) for the round-trip property. Added to
`npm run test:properties`. No production code changed.
