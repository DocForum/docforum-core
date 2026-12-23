[Phase 5] `GET /facilities/eligible` gains an optional `q` filter
([issue #526](https://github.com/DocForum/docforum-core/issues/526)):
trimmed, 2–100 chars, case-insensitive substring match on the facility name,
combinable with every existing filter (`type`, `capabilityType`, `near`,
`sort`). Backed by a new trigram GIN index on `FacilityProfile.name`
(`FacilityProfile_name_trgm_idx`); `%` and `_` are escaped so the match is
literal under `ILIKE ... ESCAPE '\'`. Capability matching stays fail
closed — a name match never makes an otherwise-ineligible facility appear.
A `q` shorter than 2 characters is `400`. Integration tests in
`backend/tests/integration/facility-distance.test.mts`.
