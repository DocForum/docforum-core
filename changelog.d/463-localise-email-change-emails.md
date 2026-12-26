Phase 9: the email-change confirmation and security-alert messages now go
through the ICU catalogues with the user's locale
([issue #463](https://github.com/DocForum/docforum-core/issues/463)).
`notifications.emailChange.confirm.*` and `notifications.emailChange.alert.*`
are in both English and French; the confirmation link is still built from
`config.auth.emailVerification.landingUrl`.
