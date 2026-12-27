Phase 5: urgent lab orders first in the facility queue
([issue #525](https://github.com/DocForum/docforum-core/issues/525)).
`listFulfillmentRecordsForFacility` now includes `labOrder.urgency` through
the existing relation (one extra batched include, not a per-row lookup);
`listFacilityQueue` sorts not-yet-completed (`pending`/`in_progress`)
records urgent-first, then `createdAt`, then `id`, and always lists them
ahead of completed (`fulfilled`/`partially_fulfilled`/`rejected`) records.
Each queue entry gains a top-level `urgency` field (`'routine' | 'urgent' |
null`; `null` for prescriptions). The query-budget test for
`GET /pharmacy-orders/facility/queue` is updated for the extra include.
