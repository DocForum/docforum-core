Phase 5: facilities can now publish a public contact phone number
([issue #522](https://github.com/DocForum/docforum-core/issues/522)).
`FacilityProfile.contactPhone` is optional, stored normalised to E.164 (reusing
the notifications module's phone normaliser before a dedicated E.164 shape
check), editable through `PATCH /facilities/me` (`If-Match`-guarded, `null`
clears it) and admin facility creation, and returned by `GET /facilities/me`
and `GET /facilities/eligible`. Migration
`20261222170000_issue_522_521_facility_contact_accessibility` adds the column.
