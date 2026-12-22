Phase 2: slot generation accepts windows that start or end off the hour
([issue #492](https://github.com/DocForum/docforum-core/issues/492)).
`POST /availability/doctors/:doctorProfileId/slots/generate` takes
`startTime`/`endTime` as `HH:MM` in the doctor's local time (minutes a
multiple of 5, `24:00` allowed as end of day, `00:00` refused as an end) as an
alternative to `startHour`/`endHour`; a body that sends both shapes, or half
of a pair, is a `400`. `buildSlotRanges` now works in minutes after local
midnight and still converts each end with `fromZonedTime`, so the DST
handling from issue #54 is unchanged and a whole-hour request produces exactly
the slots it did before. Unit tests cover a spring-forward and a fall-back
day, a property test checks hour/`HH:MM` equivalence and generates windows on
a 5-minute grid, and an integration test generates an 08:30–12:30 window. The
overlap exclusion constraint (issue #287) remains the final guard. The batch
endpoint (issue #493) still takes whole hours. No schema changes.
