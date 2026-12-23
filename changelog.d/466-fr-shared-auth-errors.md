Phase 9: French messages for the shared and auth error codes
([issue #466](https://github.com/DocForum/docforum-core/issues/466)).
`en.json` and `fr.json` now carry an `errors.<CODE>` entry for every
`shared` and `auth` code in `error-catalogue.ts`, except `DUPLICATE_RECORD`,
`INVALID_REFERENCE`, `NOT_FOUND` and `INTERNAL` (added by issue #464). The
English entry is the catalogue's default message. `localizedErrorMessage` now
keeps the thrower's own message for English responses, so English output is
unchanged even where a call site passes a more specific message; a French
response gets the generic translated text for the code, which drops the
specific detail some call sites add (for example the seconds in
`LOGIN_THROTTLED`, the length in `PASSWORD_TOO_SHORT`, and the field
messages joined into `VALIDATION_FAILED`, which stay in `details.fields`).
No schema or endpoint changes.
