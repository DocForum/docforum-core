Slot generation now handles windows that touch the hour a spring-forward clock change skips (follow-up
to [issue #492](https://github.com/DocForum/docforum-core/issues/492)). `date-fns-tz` moves a skipped
local time back by the size of the jump, so on 2027-03-28 a London window of 00:00-01:00 was rejected
and one of 01:00-03:00 opened slots from 00:00. A skipped time now means the moment the clock jumps,
and a window that is skipped entirely creates no slots instead of failing the request. The nightly
property tests had failed on this since 2026-12-23.
