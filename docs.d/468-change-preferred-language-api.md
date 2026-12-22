---
file: docs/api/README.md
after: "| `POST /auth/change-email/confirm` | public |"
---
| `PATCH /auth/me/locale` | any authenticated user | `{ locale }` | Changes the caller's preferred language (issue #468). `locale` must be one of the values exported as `SUPPORTED_LOCALES` from `backend/src/i18n/index.ts` (`en`, `fr` today) — validation reads that list, so it cannot drift from the catalogues. Anything else is `400 UNSUPPORTED_LOCALE`; a successful call answers `200 { locale, version }` and bumps `User.version`. Emails, notifications and exports use the new value on their next database read, so the next password-reset or verification email is already in the new language. Error messages follow the locale in the **access token**, so they change on the next `POST /auth/refresh` or login (at most one access-token TTL, 15 minutes, later) — `tokenVersion` is not bumped, so the caller stays signed in. |
