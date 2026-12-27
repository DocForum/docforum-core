Error responses now name the language they answered in
([issue #467](https://github.com/DocForum/docforum-core/issues/467)).
`errorHandler` sets `Content-Language` to the locale it actually used — `en`
when a code has no translation and the English fallback was sent, not the
requested locale — and appends `Accept-Language` to `Vary` alongside the
`Origin` CORS already sets (and the `Accept-Encoding` compression adds), so a
shared cache can't hand one user's French error to another. The new
`errorMessageLocale` in `src/i18n` reports the language used; codes, statuses
and response bodies are unchanged.
