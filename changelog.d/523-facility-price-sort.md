[Phase 5] `GET /facilities/eligible` gains `sort=distance|price`
([issue #523](https://github.com/DocForum/docforum-core/issues/523)).
`distance` is the pre-existing default; `price` requires `catalogItemCode`
(`400` otherwise) and orders ascending by the price in force for that item
(and `asset`, default native XLM), price-on-request facilities last, ties
broken by distance then id. Ordering and `limit` are both applied in the
same DB query — a `LEFT JOIN LATERAL` mirroring `selectCurrentPrice`'s
"latest effectiveFrom <= at" rule — so `limit` returns the cheapest N rather
than the nearest N re-sorted in memory, and `sort=price` combines with every
other filter (`near`/`radiusKm` still filter when given). Integration tests
in `backend/tests/integration/facility-prices.test.mts`.
