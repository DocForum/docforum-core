Tests: unit coverage for the ICS calendar feed serializer
([issue #530](https://github.com/DocForum/docforum-core/issues/530)).
Added `backend/tests/unit/calendar-ics.test.ts` covering CRLF endings,
75-octet folding, multi-byte characters across folds, text escaping,
cancelled events, empty feeds and UTC timestamps. No production change.
