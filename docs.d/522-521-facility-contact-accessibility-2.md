---
file: ARCHITECTURE.md
section: 4.1 User / Role model
---
**Facility contact phone and accessibility attributes (issues #522, #521):**
`FacilityProfile` gains five nullable columns. `contact_phone` (text, E.164,
normalised the same way the notifications module normalises SMS numbers) is
the facility's own public business number shown to patients choosing it from
`GET /facilities/eligible` — not a personal number. `step_free_access`,
`accessible_toilet`, `accessible_parking` and `hearing_loop` (each boolean,
nullable) are a closed, tri-state accessibility vocabulary: `true`, `false`,
or `null` ("unknown", the default — never collapsed into `false`). All five
are edited only through `PATCH /facilities/me` (`If-Match`-guarded, same
conditional update as every other profile field) and returned by
`GET /facilities/me` and `GET /facilities/eligible`. `GET /facilities/eligible`
also accepts `?accessible=stepFree,accessibleToilet,...`, which keeps only
rows where every named attribute is exactly `true` in SQL (`unknown` and
`false` both excluded, never defaulted in).
