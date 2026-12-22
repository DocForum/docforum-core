Phase 2: generate the same slot window for several days in one request
([issue #493](https://github.com/DocForum/docforum-core/issues/493)).
`POST /availability/doctors/:doctorProfileId/slots/generate-batch` applies
the existing single-day generation rules to an explicit list of up to 31
unique dates (not a recurrence engine — PRD §8.3.6 stays deferred). A date in
the past or beyond the generation horizon fails the whole request with
`400`; a date covered by a closure, or one that overlaps an existing slot,
is skipped and reported per date instead of failing the batch. The slots
actually created are inserted in one transaction, so a DB failure partway
through leaves nothing half-written. Same authorization as the single-day
route.
