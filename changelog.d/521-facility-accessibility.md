Phase 5: facility profiles carry four closed, tri-state accessibility
attributes — `stepFreeAccess`, `accessibleToilet`, `accessibleParking`,
`hearingLoop` ([issue #521](https://github.com/DocForum/docforum-core/issues/521)).
Each is `true`, `false`, or `null` ("unknown", the default — never collapsed
into `false`). Self-service editable through `PATCH /facilities/me`, returned
by `GET /facilities/me` and `GET /facilities/eligible`, and filterable there
via `?accessible=stepFree,accessibleToilet,...` (every named attribute must be
exactly `true`). Shares the same migration as issue #522.
