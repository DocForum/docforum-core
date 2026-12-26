Phase 9: users can change their preferred language
([issue #468](https://github.com/DocForum/docforum-core/issues/468)).
New authenticated `PATCH /auth/me/locale` endpoint (`{ locale }`) changes
`User.locale`; the accepted values come from `SUPPORTED_LOCALES` in
`backend/src/i18n/index.ts` (`en`, `fr`), and an unsupported value answers
`400 UNSUPPORTED_LOCALE`. The write bumps `User.version` as `PATCH /patients/me`
does. Emails and notifications use the new value immediately (they read the
database); error messages use the locale in the access token, so they change
on the next refresh or login. No schema change — `User.locale` already existed.
