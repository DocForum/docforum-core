Phase 2: record the languages a doctor consults in and filter search by them
([issue #496](https://github.com/DocForum/docforum-core/issues/496)).
`DoctorProfile.languages` is a `text[]` of ISO 639-1 primary language subtags
(e.g. `en`, `fr`, `yo`), normalised to lowercase and deduped on write,
editable through `PATCH /doctors/me`. Returned in public doctor list/detail
responses. `GET /doctors?language=fr` matches any of the doctor's languages,
combinable with `specialty`/`q`/`symptom` and keyset pagination; an empty
array ("unknown") never matches the filter. Backed by a GIN index
(`DoctorProfile_languages_gin_idx`).
