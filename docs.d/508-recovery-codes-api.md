---
file: docs/api/README.md
after: "| `POST /auth/2fa/disable` | access token | `{ code }` (current TOTP or recovery code) |"
---
| `POST /auth/2fa/recovery-codes` | access token | `{ code }` (current TOTP code only) | Regenerates the recovery codes. Verifies a current TOTP code (a recovery code is refused) with the replay guard, then deletes all existing codes and issues ten new single-use codes in one transaction. Returns `{ recoveryCodes }` once. `409 TWO_FACTOR_NOT_ENABLED` when 2FA is off; a wrong or replayed code is `401`. Records a `user.two_factor_recovery_codes_regenerated` audit event without code material. |
