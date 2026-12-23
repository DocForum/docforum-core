Phase 8: `POST /auth/2fa/recovery-codes` replaces a user's two-factor recovery
codes with a fresh set ([issue #508](https://github.com/DocForum/docforum-core/issues/508)).
It requires an authenticated session plus a current TOTP code (a recovery code
is refused), respects the replay guard, deletes old codes and issues the new
ones in one transaction, and records a
`user.two_factor_recovery_codes_regenerated` audit event without code
material. The new codes are returned once. Integration tests cover success,
wrong code, 2FA not enabled, replay, and old codes stopping work.
