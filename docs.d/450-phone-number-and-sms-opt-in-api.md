---
file: docs/api/README.md
after: "| `POST /auth/change-email/confirm` |"
---
| `GET /auth/phone` | access token | — | Returns `{ phone, version }` for the caller with a strong `ETag` matching `User.version`. `phone` is `null` when unset. |
| `PATCH /auth/phone` | access token | `{ phone: string \| null }` | Sets or clears the caller's phone. Requires `If-Match`. The number is normalised with the SMS helper and must be E.164 (`400 INVALID_PHONE` otherwise). Changing or clearing the number opts the previous number out of SMS; the new number starts not opted in. Ownership of the number is not verified by SMS in this version. |
