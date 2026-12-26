---
file: docs/api/README.md
after: "| `POST /auth/login` | none | `{ email, password }` |"
---
| `GET /auth/password-policy` | none | — | Returns the current password rules `{ minLength, maxBytes, rejectsCommonPasswords: true }` built from the same constants the validator uses. The common-password list is never returned. Cached briefly with `Cache-Control: public, max-age=300` — a deliberate exception to the global `no-store` because the response holds no user data. `maxBytes` is a UTF-8 byte limit, not a character count. |
