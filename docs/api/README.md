# API docs

Endpoints are grouped by module below. Which phases are built is tracked
in `ROADMAP.md`, not here. Keep this file in sync with
`backend/src/modules/*/routes` (AGENTS.md doc-update rule): when you add or
change an endpoint, edit its row in place, or add new rows through a
`docs.d/` fragment under that module's heading (`docs.d/README.md`), and
leave the rest of the file alone.

Base URL: `http://localhost:4000` locally (`PORT` in `.env`). A machine-readable OpenAPI 3.1 spec is generated and committed — see the "OpenAPI specification" section below.

Every response carries `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `X-Frame-Options: DENY` and `Cache-Control: no-store` (a route may override `Cache-Control`; the SSE stream sends `no-store, no-transform`). `Strict-Transport-Security` is sent in production only. `X-Powered-By` is not sent. An unknown route returns `404 { "code": "ROUTE_NOT_FOUND", "message": "Not found.", "requestId": "<id>" }`. Prisma not-found, foreign-key and uniqueness failures map to `404 NOT_FOUND`, `422 INVALID_REFERENCE` and `409 DUPLICATE_RECORD`, with generic messages that never name a table or constraint (issues #334, #115). Every error body — including the `429` rate-limit response — carries `requestId`, the same id as the `X-Request-Id` response header (issue #551). Issue #332.

## Health

| Method & path | Auth | Notes |
|---|---|---|
| `GET /health/live` | none | Process liveness only; returns `200` while the HTTP process is running. |
| `GET /health/ready` | none | Cached for three seconds. Returns `200` when required configuration, Postgres, and the latest committed Prisma migration are ready; otherwise `503`. A configured Stellar RPC result and the object-storage probe (`objectStorage`: `disabled` / `reachable` / `unavailable`, a cheap HEAD on the bucket — issue #367) are reported separately and do not make the whole API unready. |
| `GET /health` | none | Backward-compatible alias for liveness. |

Request-body errors (issue #333), on every route that parses JSON:
`400 INVALID_JSON` (malformed JSON), `413 PAYLOAD_TOO_LARGE` (over
`express.json()`'s limit), `415 UNSUPPORTED_ENCODING` (unknown
`Content-Encoding`), `415 UNSUPPORTED_CHARSET`, `400 REQUEST_ABORTED`, and
`400 INVALID_REQUEST_BODY` (e.g. a corrupt gzip body), all in the
`{ code, message, requestId }` envelope. The lab-result upload keeps its own
`413 LAB_RESULT_TOO_LARGE`.

## Auth (`/auth`) — `backend/src/modules/auth`

| Method & path | Auth | Body | Notes |
|---|---|---|---|
| `POST /auth/signup` | none | `{ role: 'patient'\|'doctor', email, password, fullName }` | **`role` is restricted to `patient`/`doctor` server-side, not just in docforum-web's UI** — facility accounts are admin-invited only (PRD OQ-2). Returns `{ user, accessToken }`; sets an httpOnly refresh cookie. Stores the best supported language from `Accept-Language` (`en` fallback) as `user.locale`. |
| `POST /auth/login` | none | `{ email, password }` | Same response shape as signup. **Throttled** (Phase 8, issue #35) — see below. |
| `POST /auth/refresh` | refresh cookie + `X-CSRF-Token` | — | Reads the httpOnly cookie (not the body). Returns a fresh `{ user, accessToken, csrfToken }` and rotates the cookie **and** the CSRF token. `403` if the CSRF token is missing/wrong or the `Origin` isn't allowlisted. |
| `POST /auth/logout` | `X-CSRF-Token` | — | Clears the refresh cookie. `204 No Content`; `403` without the CSRF header or from a disallowed `Origin`. |
| `POST /auth/verify-email` | none | `{ token }` | Redeems the token from the verification email. `200 { emailVerifiedAt }`. Errors are `400` with `code: 'INVALID_VERIFICATION_TOKEN'` (unknown / already used) or `code: 'VERIFICATION_TOKEN_EXPIRED'`. Single-use and atomic — two concurrent redemptions can't both succeed. |
| `POST /auth/verify-email/resend` | access token | — | Re-sends to the caller's own address. `200 { resendAfterSeconds }`. `409 EMAIL_ALREADY_VERIFIED` if already verified; `429 EMAIL_VERIFICATION_RATE_LIMITED` if a mail went out less than `EMAIL_VERIFICATION_RESEND_INTERVAL_SECONDS` ago (default 60). Authenticated and account-scoped on purpose — no email in the body, so it can't be used to enumerate accounts. |
| `POST /auth/change-email/request` | patient, doctor, admin | Authenticated. Body `{ newEmail, password }`. Requires current password confirmation with brute-force protection. Generates expiring `EmailChangeToken`, sends confirmation link to new email and alert notice to current email. Emits `email_change.requested` AuditEvent. |
| `POST /auth/change-email/confirm` | public | Body `{ token }`. Atomically changes account email and sets `emailVerifiedAt` if token is valid and unconsumed, and new address is not taken. Emits `email_change.confirmed` AuditEvent. |

### Email verification (Phase 8, issue #34)

`POST /auth/signup` creates the account **unverified** (`user.emailVerifiedAt`
is `null` in the response and in `GET`-style payloads). Unverified accounts
can login, refresh, and browse; they get
`403 { message, code: 'EMAIL_NOT_VERIFIED' }` from mutating routes that
depend on a trustworthy contact address:

-` POST /appointments` (booking)
-` POST /consultations`, `POST /consultations/:id/referrals`
- `POST /referrals`, `POST /referrals/from-consultation/:id`,
  `POST /referrals/:id/{accept,decline}`
- `POST /payments/wallet-link`, `POST /payments/intents/:id/prepare`,
  `POST /payments/intents/:id/{fund,release,refund}`

(`GET`-style routes — lists, availability, the admin referral queue —
are deliberately *not* gated on verification: browsing needs no contact
address.)

That guard reads the database rather than trusting a claim in the access
token, so verifying in one tab unblocks the caller immediately instead of
after the 15-minute token TTL.

**No email provider is integrated yet** (Phase 6, issue #17) —
`backend/src/modules/auth/services/email-dispatcher.ts` is the
provider-agnostic seam and currently drops the message (logging only the
subject and recipient, never the body/token). On a hosted deployment, an
operator can mark an address verified out-of-band with
`node backend/scripts/mark-email-verified.mjs <email>`; see
`scripts/README.md`. This is a documented interim, not the end state.

Env knobs: `EMAIL_VERIFICATION_TOKEN_TTL_MINUTES` (default 1440),
`EMAIL_VERIFICATION_RESEND_INTERVAL_SECONDS` (default 60),
`EMAIL_VERIFICATION_LANDING_URL` (where the emailed link points).

### CSRF (Phase 8, issue #37)

The refresh cookie is `SameSite=None; Secure` in production (docforum-web on
GitHub Pages and this API on Render are different sites), so **any** website
can cause a browser to send it to `/auth/refresh` / `/auth/logout`. Those two
routes are therefore protected by:

1. **A required `X-CSRF-Token` header** carrying the `csrfToken` from the
   login/signup/refresh response body. It's a claim inside the refresh JWT
   for that session, so it rotates together with the cookie and needs no
   server-side state. On `/auth/logout` there is no session token to match
   against, so the header's presence is required instead (the impact of a
   forged logout is a forced sign-out, not data loss).
2. **An `Origin` allowlist** — a request whose `Origin` is present and not on the CORS allowlist is rejected with `403 Origin not allowed.`
3. **An explicit per-environment CORS allowlist** — `CORS_ORIGINS`
   (comma-separated; `CORS_ORIGIN` still works as a single origin).
   Production defaults to `https://docforum.github.io`; local dev to
   `http://localhost:5173` and `http://127.0.0.1:5173`.

**Why not a double-submit cookie** (the usual default): a cookie set by this
API is a third-party cookie to `docforum.github.io`, so docforum-web's
JavaScript can never read it — the value therefore has to travel in the
response body instead. See `backend/src/middleware/csrf.ts`.

**Client requirements (docforum-web):**

- Store `csrfToken` from the signup/login/refresh response next to the access
  token (in memory), and replace it on every refresh response.
- Send it on the two cookie-authenticated calls:
  `fetch(url, { method: 'POST', credentials: 'include', headers: { 'X-CSRF-Token': csrfToken } })`.
- A `403` there means re-login, not retry.

**Requests with no `Origin` header** (curl, server-to-server): allowed past
the Origin check, but the CSRF header is still required — an attacker's page
can't win by suppressing `Origin`. Sessions issued before this change carry no `csrf` claim in their refresh token, so they are rejected with `403` and need one re-login.

### Login throttling (Phase 8, issue #35)

`POST /auth/login` is rate-limited **per normalised email and per client
IP**, with state in Postgres (so it survives restarts and doesn't assume a
single instance). Bucket size is capped by the first limit reached:

| Phase | Response |
|---|---|
| Below `LOGIN_THROTTLE_BACKOFF_AFTER` failures (default 3) in the window | normal `401 { message: 'Invalid email or password.' }` |
| At/after it | `429` with a `Retry-After: <seconds>` header, growing exponentially (`LOGIN_THROTTLE_BACKOFF_BASE_SECONDS` × 2, capped at `LOGIN_THROTTLE_BACKOFF_MAX_SECONDS`) |
| At `LOGIN_THROTTLE_LOCK_AFTER` failures (default 10) | `429` locked for `LOGIN_THROTTLE_LOCK_SECONDS` (default 15 min). The lock is set once per window and is not extended by further attempts |
| Window (`LOGIN_THROTTLE_WINDOW_SECONDS`, default 15 min) | New window restarts the count at 1 and clears the lock |

A successful login clears the ** per-account** counter. The per-IP bucket is left alone, so one valid login can't reset a shared-IP budget.

Clients should honour `Retry-After` and must **not** treat a  `429` as "account locked permanently". The response is identical for a real and a
non-existent address, and for a locked and a backing-off bucket — it
deliberately reveals nothing about whether the account exists (an absent
account also pays bcrypt's comparison cost, so timing doesn't leak either).

`POST /auth/login-attempts/clear` (admin-only) clears a lock a legitimate
user is stuck behind: body `{ email?, ip? }` (at least one), returns
`{ cleared }`. Clear **both** when a lock was taken out via the account's IP,
or the IP bucket will keep refusing them. It's logged to the server console
— the `AuditEvent` table (ARCHITECTURE .md §4.10) records booking, doctor
verification, payments and the referral admin actions, but not the
login-throttle clear, so that's still the interim record.

Under the hood this uses Express's `trust proxy` setting via the
`TRUST_PROXY` env var: `1 ` behind Render's single proxy hop, `false` (the
default) locally. See `ARCHITECTURE.md` §7 — the wrong value is a security
bug in either direction. A cleanup interval in `src/server.ts` prunes
buckets whose last failure is older than
`LOGIN_THROTTLE_PRUNE_AFTER_SECONDS` (default 24 h).

Access tokens: `Authorization: Bearer <token>`, 15-minute TTL, no
revocation list yet (see `ARCHITECTURE_ESSENTIALS.md` known gaps —
JWT refresh rotation without a revocation list). Refresh tokens: httpOnly
cookie, 30-day TTL, `SameSite=None; Secure` in production and
`Lax`/insecure locally — the attributes live in `config.cookie`
`backend/src/config/sections/cookie.ts`) so the refresh and CSRF cookies can never
drift apart. See `docs/adr/0003` for why production needs `SameSite=None`.

Every token carries a `tv` claim (the user's `tokenVersion` at issue time).
Bumping `User.tokenVersion` — which password reset does — invalidates every
outstanding refresh token for that user at the next refresh. This is the
interim kill switch for issue #33; the fuller revocation list (per-session
revocation, #18) is still open, so a bumped-away **access** token keeps
working until its 15-minute TTL elapses. Refresh tokens are checked
against `tokenVersion` on every `POST /auth/refresh`.

### Two-factor authentication (Phase 8, issue #36)

| Method & path | Auth | Body | Notes |
|---|---|---|---|
| `POST /auth/2fa/setup` | access token, or an `mfa_enrollment` token when `TOTP_REQUIRE_FOR_ADMIN` applies to the account | — | Starts enrolment and returns `{ secret, otpauthUri }` (shown once; the secret is stored encrypted). Calling it again before `enable` replaces the pending secret. `409 TWO_FACTOR_ALREADY_ENABLED` once enrolled. |
| `POST /auth/2fa/enable` | access token, or `mfa_enrollment` | `{ code }` | Confirms enrolment with one valid TOTP code and returns `{ recoveryCodes }` — ten single-use codes, visible only here (only their hashes are stored). A wrong/expired code is `400`. |
| `POST /auth/2fa/verify` | `mfa_pending` token in the body (no access token) | `{ mfaToken, code }` | Second login step. `code` is a 6-digit TOTP code **or** a recovery code. Returns the same `{ user, accessToken, csrfToken }` as login and rotates the refresh cookie. Each TOTP time step and each recovery code is accepted **once**; a replay is `401 INVALID_TOTP_CODE`. An expired half-token is `401 INVALID_MFA_TOKEN`. |
| `GET /auth/2fa/status` | access token | — | `{ enabled, unusedRecoveryCodes }`. |
| `POST /auth/2fa/disable` | access token | `{ code }` (current TOTP or recovery code) | Turns 2FA off and deletes the secret and recovery codes. `204`. A wrong code is `401`. |

`POST /auth/login` answers `200 { mfaRequired: true, mfaToken }` instead of an
access token when the account has 2FA enabled. `mfaToken` is short-lived
(`TOTP_MFA_TOKEN_TTL_MINUTES`, default 5) and is rejected by every route
except `POST /auth/2fa/verify`. When `TOTP_REQUIRE_FOR_ADMIN=true` and an
admin without 2FA logs in, the response instead carries
`{ enrollmentRequired: true, enrollmentToken }`, and that token is accepted
only by `2fa/setup` and `2fa/enable`. `TOTP_ISSUER` sets the issuer shown in
the authenticator app (default `DocForum`).

### Admin account directory (Phase 8, issue #275)

`GET /admin/users` is admin-only and read-only. It exists so support work
("find this account's id") no longer needs database access.

| Method & path | Auth | Query | Notes |
|---|---|---|---|
| `GET /admin/users` | admin | `role` (`patient`\|`doctor`\|`facility`\|`admin`), `state` (`active`\|`deactivated`\|`deleted`), `emailPrefix`, `limit` (1–200, default 50), `cursor` | Newest first, keyset-paged on `(createdAt DESC, id DESC)` like the audit list. Returns `{ items, nextCursor }`. Items are account-level fields only: `id`, `email`, `role`, `locale`, `emailVerifiedAt`, `deactivatedAt`, `deletedAt`, `deleted`, `createdAt`, `updatedAt` — never `passwordHash`, token fields, TOTP secrets or any clinical data. A deleted (tombstoned) account has `deleted: true` and `email: null`; its internal `deleted+<id>@deleted.invalid` placeholder is never returned. Unknown parameters and a malformed cursor are `400`. `emailPrefix` is an indexed prefix match (no wildcard interpretation). |

### Admin invite list and revocation (Phase 8, issue #277)

`POST /admin/invites` already issues a single-use invite; these two
admin-only routes make outstanding invites visible and cancellable.

| Method & path | Auth | Query / body | Notes |
|---|---|---|---|
| `GET /admin/invites` | admin | `status` (`pending`\|`redeemed`\|`expired`\|`revoked`, default `pending`), `limit` (1–200, default 50), `cursor` | Newest first, keyset-paged on `(createdAt DESC, id DESC)`: `{ items, nextCursor }`. Item: `{ id, email, status, expiresAt, consumedAt, revokedAt, invitedByUserId, createdAt }`. The token hash is never selected or returned. `status` is derived: `revoked` if `revokedAt`, else `redeemed` if `consumedAt`, else `expired` past `expiresAt`, else `pending`. |
| `DELETE /admin/invites/:id` | admin | — | Revokes an unredeemed invite with one conditional `UPDATE` (`consumedAt IS NULL AND revokedAt IS NULL`). `200 { invite, alreadyRevoked }`; revoking an already-revoked invite is idempotent (`alreadyRevoked: true`, no second audit event). `409` if it was already redeemed. Writes an `admin_invite.revoked` `AuditEvent` in the same transaction (metadata carries ids only — never the invited address). A revoked invite's redemption fails with `400`. |

## Doctors (`/doctors`) — `backend/src/modules/doctors`

| Method & path | Auth | Notes |
|---|---|---|
| `GET /doctors` | none | Query: optional `specialty` slug, typo-tolerant `q`, `symptom` slug (curated mapping, ranked by mapping strength — issue #60), `language` (BCP 47 subtag, matches any of the doctor's languages — issue #496), `availableBefore` (ISO date-time), `limit` (1–50, default 20), and keyset `cursor`. Returns `{ items: [{ id, fullName, languages, nextAvailableAt, specialties: [{ id, name, slug }] }], nextCursor }`; only verified, currently-bookable (`acceptingNewBookings: true` — issue #495) profiles and public fields are returned. One/two-character queries use prefix matching; longer queries use `pg_trgm` similarity. `nextAvailableAt` is the ISO timestamp of the earliest open future slot, or `null`. With `symptom`, an unknown, retired or unmapped symptom is a `200` with empty `items` and an explanatory `hint`. |
| `GET /doctors/:doctorProfileId` | none | Public detail for one verified, active doctor, whether or not they are currently accepting new bookings. Returns `{ id, fullName, languages, acceptingNewBookings, nextAvailableAt, specialties: [{ id, name, slug }] }`. Returns `404` for unknown, unverified or deactivated doctors. |
| `GET /doctors/me` | doctor | Returns the caller's own `DoctorProfile`. |
| `PATCH /doctors/me` | doctor | Updates the caller's own `DoctorProfile` under optimistic concurrency (`If-Match: "<version>"`). Body `{ fullName?: string, timeZone?: string, acceptingNewBookings?: boolean, languages?: string[] }`, requiring at least one field. `timeZone` must be a canonical IANA time zone identifier (or `UTC`). Modifying `timeZone` preserves the absolute UTC timestamps of existing slots and appointments. `acceptingNewBookings: false` (issue #495) hides the doctor from `GET /doctors`, refuses direct booking of their open slots with `409 DOCTOR_NOT_ACCEPTING_NEW_BOOKINGS`, and excludes them from specialty-only referral routing — it does not affect existing appointments, explicit (named-doctor) referrals, follow-up bookings or pending waitlist offers. `languages` (issue #496) is an array of ISO 639-1 subtags, normalised to lowercase and deduped on write; an empty array means "unknown", not "no languages". |
| `PUT /doctors/me/specialties` | doctor | Body `{ specialtyIds: string[] }`; replaces the caller's specialty assignments. Unknown ids return `400`. |
| `PATCH /doctors/:doctorProfileId/verification` | admin | Body `{ status: 'pending'\|'verified'\|'rejected' }`. Manual, admin-gated per PRD FR-3 — there is no automated verification pipeline. |
| `GET /admin/doctors/verification-queue` | admin | Query: optional `kind` (`profile`\|`specialty`), `specialty` (id or slug), `limit` (default 20, max 100), keyset `cursor`. Returns pending doctor profiles and pending doctor specialty assignments ordered oldest first, with non-clinical review data, queue age in seconds, `isDeactivated` flag, and `acceptingNewBookings` flag (issue #495). |
| `PATCH /doctors/:doctorProfileId/specialties/:specialtyId/verification` | admin | Body `{ status: 'pending'\|'verified'\|'rejected', rejectionReason? }`. Reviewer identity is derived server-side from authenticated admin; `reviewDate` is set server-side. Requires `rejectionReason` (up to 200 chars) when rejecting. Emits transactional `AuditEvent` (`doctor_specialty.verification_changed`); no-op if status is unchanged. |

## Specialties (`/specialties`) — `backend/src/modules/doctors`

| Method & path | Auth | Notes |
|---|---|---|
| `GET /specialties` | none | Lists the seeded specialty catalog as `{ id, name, slug, verifiedDoctorCount }` records. `verifiedDoctorCount` counts verified, active, currently-bookable doctors holding the specialty (same eligibility as `GET /doctors`), computed in one grouped query; `?nonEmpty=true` hides specialties with none (issue #366). |

## Symptoms (`/symptoms`) — `backend/src/modules/doctors`

Curated symptom vocabulary (issue #60) used by `GET /doctors?symptom=`. It is
reviewed, admin-managed guidance for finding a specialty — not a diagnosis and
not an automated triage tool. Retired symptoms are hidden from search.

| Method & path | Auth | Notes |
|---|---|---|
| `GET /symptoms` | none | Query: optional `q` (prefix match for short terms, `pg_trgm` similarity for 3+ characters), `limit` (1–50, default 10). Returns `{ items: [{ id, name, slug }] }`; without `q` it lists the active vocabulary alphabetically. |
| `GET /admin/symptoms` | admin | Every symptom, including retired, with its `specialties: [{ specialtyId, weight, specialty: { name, slug } }]`. |
| `POST /admin/symptoms` | admin | Body `{ name, slug? }` (`slug` derived from `name` when omitted). `409` on a duplicate name or slug. |
| `PATCH /admin/symptoms/:id` | admin | Body `{ name?, isRetired? }`; at least one field is required. Audits rename/retire/unretire. |
| `PUT /admin/symptoms/:id/specialties` | admin | Body `{ mappings: [{ specialtyId, weight }] }`, `weight` 1–5. **Replaces** the whole mapping set (an omitted specialty becomes unmapped); duplicate ids keep the highest weight. Unknown specialty ids and out-of-range weights are `400`. |
| `GET /admin/specialties` | admin | Lists all specialties in the catalog, including retired ones (`isRetired: true`). |
| `POST /admin/specialties` | admin | Body `{ name: string, slug?: string }`. Creates a new specialty (slug is generated if omitted). Audited (`specialty.created`). `409` on duplicate name or slug. |
| `PATCH /admin/specialties/:id` | admin | Body `{ name?: string, isRetired?: boolean }`. Renames a specialty; slug stays immutable. Audited (`specialty.renamed`). `409` on duplicate name. |
| `POST /admin/specialties/:id/retire` | admin | Retires a specialty (`isRetired: true`). Retired specialties disappear from public `GET /specialties` and cannot be newly assigned to doctors, but existing links and referrals keep working. Audited (`specialty.retired`). |

## Availability (`/availability`) — `backend/src/modules/availability`

| Method & path | Auth | Body | Notes |
|---|---|---|---|
| `GET /availability/doctors/:doctorProfileId/slots` | none | — | Lists that doctor's open, future slots. Public on purpose — a patient needs to see availability before signing in. **Returns `409` if the doctor's account is deactivated or deleted.** |
| `POST /availability/doctors/:doctorProfileId/slots/generate` | doctor (self only) | `{ date: 'YYYY-MM-DD', startHour, endHour, slotLengthMinutes }` or `{ date, startTime: 'HH:MM', endTime: 'HH:MM', slotLengthMinutes }` | Fixed-length, single-day generation — no recurrence engine (ARCHITECTURE.md §6.3.6 guardrail). Idempotent: re-running with an overlapping range skips slots that already exist rather than erroring or duplicating. `startTime`/`endTime` (issue #492) are the doctor's local time, minutes a multiple of 5, `24:00` allowed as end of day; send them or the hour pair, not both. |

- `GET /availability/doctors/:doctorProfileId/slots`: supports optional `?from=&to=` ISO date-time query parameters (capped to 31 days span, default to next 14 days, `from` in the past clamped to `now`). Backed by composite index `(doctorProfileId, status, startTime)`.

## Appointments (`/appointments`) — `backend/src/modules/appointments`

| Method & path | Auth | Body | Notes |
|---|---|---|---|
| `POST /appointments` | patient | `{ availabilitySlotId, patientProfileId? }` | **The concurrency-critical endpoint** — see `ARCHITECTURE.md §5.1` and `backend/tests/integration/booking.test.mts`. `409` if the slot is no longer open **or the doctor's account is deactivated/deleted**. Load-tested under contention (Phase 9, issue #86) — see `backend/tests/load/README.md`. `patientProfileId` (Phase 8, issue #42) books for a dependent you're an active guardian of; omit it (or pass your own profile id) to book for yourself. Someone else's profile or dependent: `404`, checked before anything is booked. A dependent whose guardianship ended (revoked / reached majority): `403 GUARDIANSHIP_INACTIVE`. |
| `GET /appointments/mine` | patient | — | Caller's own appointments, most recent first. `?patientProfileId=` lists an active dependent's instead (same authorisation as booking). |
| `GET /appointments/doctor/today` | doctor | — | Caller's scheduled appointments whose slot starts in the doctor's current calendar day, computed in `DoctorProfile.timeZone` (issue #290), ordered by slot start then id. |
| `PATCH /appointments/:appointmentId/status` | doctor (treating doctor only) | `{ status: 'completed'\|'cancelled'\|'no_show' }` | Issue #3's lifecycle, and the trigger for the referral cascade (#67): if the appointment came from a referral, the referral moves in the same transaction (completed → referral completed; cancelled → referral back to `pending` and the slot released; no-show → count++, pending until `NO_SHOW_EXPIRY_THRESHOLD` (2) then `expired`). `409` unless the appointment is still `scheduled`. |
| `PATCH /appointments/:appointmentId/cancel` | patient (own appointment) | — | Patient-side cancellation, `scheduled` only. Same slot-release + cascade behaviour as above. |
| `POST /appointments/:appointmentId/check-in` | patient (own appointment) | — | Records the patient's arrival time (`checkedInAt`). Only allowed within a window around the appointment start (`CHECK_IN_WINDOW_MINUTES`, default 30 before/after). `409` if already checked in or outside the window. |
| `PATCH /appointments/:appointmentId/start` | doctor (treating doctor only) | — | Marks the appointment as `in_progress` and records `startedAt`. `409` unless `scheduled` (and checked in, if check-in is required). |
| `PATCH /appointments/:appointmentId/complete` | doctor (treating doctor only) | — | Marks the appointment as `completed` and records `completedAt`; same referral cascade as the status transition above. `409` unless `in_progress`. |
| `GET /appointments/:appointmentId/queue` | patient (own appointment) or treating doctor | — | Returns `{ position, estimatedWaitMinutes, checkedInAt, startedAt }` for the caller's own appointment only — never other patients' details. Position is the count of earlier same-day appointments for that doctor still not completed; the estimate is a simple running-average delay (actual start minus scheduled start) applied to the remaining appointments ahead in the queue. |
| `GET /appointments/doctor` | doctor | — | Caller's appointments over an arbitrary date range (`?from=&to=&status=`, capped at 31 days), interpreted in their profile `timeZone`. Returns slot times and patient display name with zero clinical details. Cancelled appointments that released their slot return with `slot: null`. |
| `GET /appointments/:id` | patient, guardian, treating doctor | — | Role-scoped appointment detail read. Returns appointment with slot times (`slot`), doctor summary (`doctor`), and origin. Only the owning patient, an active guardian of a dependent patient, or the treating doctor may access; all other callers (including admins, for clinical privacy) receive `404`. Cancelled appointments with a released slot return `slot: null`. Emits strong `ETag` carrying the appointment's integer `version`. |

## Intake (`/intake`) — `backend/src/modules/intake`

| Method & path | Auth | Body | Notes |
|---|---|---|---|
| `POST /intake` | patient | `{ symptoms: [{ symptom, duration, severity }], freeTextNotes? }` | Creates a structured intake record for the caller's own patient profile. Severity is `mild`, `moderate` or `severe`. |
| `GET /intake/mine` | patient | — | Returns only the caller's intake history and records the read in the PHI access log. |

## Consultations (`/consultations` + `/appointments`) — `backend/src/modules/consultations`

Phase 2, issue #4 (close-once) and Phase 3's referral slice. The module owns
the `Consultation` row: **one writer**, `consultationsService.createConsultation`,
reached through three addresses — the appointment-scoped close route, the
`/consultations` create route, and the orders flow's consultation step (which
adds its own verified-doctor gate and delegates). Same guarantees regardless
of the address.

| Method & path | Auth | Body | Notes |
|---|---|---|---|
| `POST /appointments/:appointmentId/consultation` | doctor (own **completed** appointment, verified email) | `{ outcome: 'resolved' \| 'referred' \| 'follow_up_needed', notes }` | Closes the appointment's consultation. `201` returns `{ consultation, appointment }`; `404` if the appointment doesn't exist **or isn't the caller's** (no existence leak); `409` if the appointment isn't `completed` or its consultation was already closed; `400` on an unknown outcome or empty/over-20k notes. |
| `POST /consultations` | doctor (own completed appointment, verified email) | `{ appointmentId, outcome?, notes? }` | The same write with the appointment in the body — Phase 3's address for it. `201` returns the consultation. `outcome` is optional here so a record can exist before sign-off; the close route above requires it. |
| `GET /consultations/:consultationId` | doctor (treating) or patient (own visit) | — | Anyone else gets `403`; unknown id `404`. `notes` comes back decrypted. |
| `GET /consultations/mine` | patient (own consultations, or guardian with `?patientProfileId=`) | — | Keyset-paginated list of the caller's consultation summaries, newest first. Query: `patientProfileId`, `limit` (default 20), `cursor`. Returns `{ items: [{ id, appointmentId, date, doctorName, outcome, createdAt }], nextCursor }`. Notes are omitted. |
| `GET /consultations/doctor` | doctor (treating doctor, verified email) | — | Keyset-paginated list of the caller's consultation summaries, newest first. Query: `limit` (default 20), `cursor`. Returns `{ items: [{ id, appointmentId, date, patientName, outcome, createdAt }], nextCursor }`. Anonymised patients show as `Deleted patient`. Notes are omitted. |
| `GET /consultations/:consultationId` | doctor (treating) or patient (own visit); active guardian with `?patientProfileId=` | query: `patientProfileId` (uuid, optional) | Issue #305: without the parameter, existing behaviour is unchanged. Naming a dependent reads their consultation (notes + addenda decrypted) only while the guardianship is active — `403 GUARDIANSHIP_INACTIVE` once revoked or at majority, `404` for an unrelated profile. Every successful read writes a PHI access log naming the viewer. |
| `POST /consultations/:consultationId/referrals` | doctor (treating, verified email) | `{ targets: [{ targetDoctorId?, targetSpecialtyId?, snapshotNotes }] }` | Issue #66 — atomic all-or-none multi-referral. Equivalent to `POST /referrals/from-consultation/:consultationId` below; both live on the referrals service, so a specialty-only target is routed at creation exactly as that row describes (issue #6). |

Once-only is a database guarantee, not an app-level check:
`Consultation.appointmentId` is `UNIQUE`, so two concurrent closes can't both
commit — the loser gets `409`. There is no amendment/edit path in v1 (an
explicit open question, not an assumption).

`notes` is clinical free text and is stored **encrypted** (AES-256-GCM
envelope, `v1:<iv>:<tag>:<data>` — ARCHITECTURE.md §4.3, issue #46); it is
returned in plaintext to the caller who just wrote it and to a permitted
reader. This requires `FIELD_ENCRYPTION_KEY_V1` (32 bytes, base64) and
optionally `FIELD_ENCRYPTION_ACTIVE_VERSION` (default `v1`) to be set; a
missing key is a `500` on the write, not a silent plaintext write. Encrypted
columns cannot be searched or indexed.

Every write also records an `AuditEvent` (`consultation.closed`) in the same
transaction, so the event exists iff the consultation was written.

### Async thread, attachments, follow-ups and sign-off (Phase 2, issues #61–#64)

| Method & path | Auth | Body | Notes |
|---|---|---|---|
| `GET /consultations/:consultationId/messages` | patient (own visit) or treating doctor | — | Issue #61. Oldest-first keyset page: `?limit=1..100&cursor=<messageId>` returns `{ messages, nextCursor }`. Bodies decrypted, attachments metadata only (no object key). Non-participants get `403`; another patient's consultation is invisible (`404`) through RLS. |
| `POST /consultations/:consultationId/messages` | participants, verified email | `{ body?, attachments?: [{ fileName, contentType, dataBase64 }] }` | Appends. Text or ≥1 attachment required. `409 CONSULTATION_THREAD_CLOSED` after `CONSULTATION_THREAD_CLOSE_AFTER_DAYS`. Attachments: JPEG/PNG/PDF, sniffed, ≤ `CONSULTATION_ATTACHMENT_MAX_BYTES` each, ≤ 5 per message, per-user quota; EXIF stripped. |
| `GET /consultations/messages/attachments/:attachmentId/download-url` | participants | — | Mints `{ url, expiresAt }`, valid for `CONSULTATION_ATTACHMENT_URL_TTL_SECONDS` (default 300). Membership re-checked here on every call. |
| `GET /consultations/messages/attachments/:attachmentId/file?expires=&signature=` | signed URL (no auth header) | — | Serves the bytes while the HMAC signature and expiry are valid; `403 ATTACHMENT_LINK_INVALID` otherwise. `Cache-Control: private, no-store`. |
| `PATCH /consultations/:consultationId/notes` | authoring doctor, verified email | `{ notes }` | Issue #64. Conditional update while unsigned; `409 CONSULTATION_NOTE_SIGNED` after sign-off. |
| `POST /consultations/:consultationId/sign-off` | authoring doctor, verified email | — | Signs once. `409 CONSULTATION_ALREADY_SIGNED` on a second attempt. |
| `POST /consultations/:consultationId/addenda` | authoring doctor, verified email | `{ body }` | Post-sign-off correction, append-only. `409 CONSULTATION_NOTE_NOT_SIGNED` before sign-off. `GET /consultations/:id` returns `signedAt` and the addenda in order. |
| `GET /follow-ups/mine` | patient | `?status=open\|booked\|expired` | Issue #63. Own follow-up requests, newest first, decrypted note snapshot. |
| `POST /follow-ups/:followUpId/book` | patient (own request), verified email | `{ availabilitySlotId }` | Books through the standard conditional slot claim; appointment origin `follow_up`. `409 FOLLOW_UP_ALREADY_BOOKED` / `FOLLOW_UP_EXPIRED`. |

Documents the close route's `followUpWindowStart` / `followUpWindowEnd`
(optional, both together, ISO-8601) for the follow-up window.


## Referrals (`/referrals`) — `backend/src/modules/referrals`

| Method & path | Auth | Body | Notes |
|---|---|---|---|
| `POST /referrals` | doctor | `{ sourceConsultationId, targetDoctorId?, targetSpecialtyId?, snapshotNotes }` | Issues #5 and #6 (routing — `docs/adr/0008-referral-routing-without-target-doctor.md`). Requires: the caller's own **completed** appointment's consultation, at least one of `targetDoctorId` / `targetSpecialtyId` (`400` otherwise), no self-referral, no duplicate target for that consultation. A named doctor must be verified (and verified in `targetSpecialtyId` when given). **A specialty-only target is routed at creation to the least-loaded eligible doctor** — verified, holds the specialty, not the referring doctor, active account; fewest `pending`+`accepted` referrals, ties broken by doctor id — and the response carries the resolved `targetDoctorId`. When nobody is eligible: `422` with `code: "REFERRAL_NO_ELIGIBLE_TARGET"` and **no referral row is written**. Writes `snapshotNotes` as a copy. A repeat doctor/specialty anywhere in the lineage **flags** the referral (`loopFlaggedAt`) for the admin queue instead of failing; chains over `REFERRAL_MAX_HOPS` (default 4) and self-referrals are `422`. |
| `POST /referrals/from-consultation/:consultationId` | doctor | `{ targets: [...] }` | Issue #66 — same atomic batch as the consultations route; the decision to allow multi-referral with independent lifecycles (and no bundle table) is `docs/adr/0017-multiple-referrals-per-consultation.md`. Duplicate doctor *or* specialty inside the batch, or against an existing referral from that consultation, fails the whole batch. Each specialty-only target is routed independently (issue #6), a batch never routes one onto a doctor it names explicitly, and a target with no eligible candidate left fails the whole batch. |
| `POST /referrals/:referralId/accept` | patient (the referred patient) | `{ availabilitySlotId }` | Issue #7. Conditional `pending → accepted` (exactly one concurrent accept wins → `409`), then books a real appointment against the **target doctor** through the same slot-claim path as `POST /appointments` — the patient picks the slot; no re-intake, the snapshot travels on the referral. `409` if the slot isn't the target doctor's **or the target doctor's account is deactivated/deleted**. Writes two audit rows in the one append-only trail: `referral.accepted` (a `Referral`-typed row) and `appointment.booked` for the appointment it booked (`origin: 'referral'`), both inside the accept's own transaction. |
| `POST /referrals/:referralId/accept` | patient (the referred patient); active guardian with `patientProfileId` in the body | `{ availabilitySlotId, patientProfileId? }` | Issue #305: a guardian accepts a dependent's referral through `resolveActingProfile`; `403 GUARDIANSHIP_INACTIVE` after revocation/majority, `404` for an unrelated profile. The appointment is booked for the dependent and the audit row carries that profile id in its metadata. |
| `POST /referrals/:referralId/decline` | patient (the referred patient); active guardian with `patientProfileId` in the body | `{ patientProfileId? }` | Issue #305: same authorisation as accept; pending-only, terminal. The `referral.declined` audit row carries the acted-for profile id. |
| `POST /referrals/:referralId/decline` | patient (the referred patient) | — | Pending-only, terminal (`409` otherwise). Writes a `referral.declined` audit row. |
| `POST /referrals/:referralId/withdraw` | doctor (the referring doctor) | `{ reason }` | Issue #308 — pending only, with a required 1–200 character reason. Reuses the existing `cancelled` status and `cancelledReason` column; accepted or terminal referrals and a lost race with accept return `409`, another doctor's referral or an unknown id returns `404`. One conditional `pending → cancelled` UPDATE (also requiring `resultingAppointmentId IS NULL`) and a `referral.withdraw` AuditEvent commit together; the reason lives in `metadata.reason`. |
| `GET /referrals/mine` | patient | — | `{ referrals, groupedByConsultation }` — grouped for the "one visit, several referrals" view (#66). |
| `GET /referrals/mine` | patient; active guardian with `?patientProfileId=` | query: `patientProfileId` (uuid, optional) | Issue #305: lists the named dependent's referrals with the same `{ referrals, groupedByConsultation }` shape. `403 GUARDIANSHIP_INACTIVE` after revocation/majority, `404` for an unrelated profile. Guardian reads are PHI-access-logged. |
| `GET /referrals/created` | doctor | — | Referrals the caller created, including ones the cascade expired (see `referringDoctorNotifiedAt`) and ones the loop guard flagged. |
| `GET /referrals/incoming` | doctor (the referral's current target) | query: `status`, `limit` (1–50, default 20), `cursor` | Issue #306: `{ items, nextCursor }`, newest first, keyset-paginated on `(createdAt, id)` through the existing `targetDoctorId` index. Defaults to `pending` + `accepted`; `expired`, `cancelled`, `declined` and `completed` need an explicit `status=...` filter. `snapshotNotes` is returned decrypted when field encryption lands. Each returned referral writes a PHI `AccessLog` row with the target doctor as viewer. Admin reassignment changes `targetDoctorId`, so a moved referral disappears from the old target's inbox and appears in the new target's. |
| `GET /referrals/admin/queue` | admin | query: `status`, `olderThan` (`48h` / `7d`), `loopFlagged` (`true`\|`false`), `targetSpecialtyId`, `targetDoctorId` | Issue #68 + #339 — stuck/aged/loop-flagged referrals filtered by specialty and target doctor, with a derived human-readable `reason` and `ageMinutes`. |
| `POST /referrals/admin/:referralId/reassign` | admin | `{ targetDoctorId, reason }` | **Pending referrals only.** Moves `targetDoctorId` (validated through the doctors service) — the snapshot, lineage and patient are untouched. Writes an `AuditEvent` (`referral.reassign`) in the one append-only audit trail, as a `Referral`-typed row. |
| `POST /referrals/admin/:referralId/cancel` | admin | `{ reason }` | Pending or accepted (`409` on terminal). Cancelling an accepted referral also cancels its live appointment through the appointments service. Writes an `AuditEvent` (`referral.cancel`) in the one append-only audit trail, as a `Referral`-typed row. `cancelled` is distinct from `expired`/`declined` so the three exits stay tellable apart. |
| `GET /referrals/admin/:referralId/audit-events` | admin | — | The referral's audit rows, read from the same `AuditEvent` table `GET /admin/audit-events` serves (`entityType: 'Referral'`, `entityId: <referralId>`): actor, role, action, from/to state, metadata (the admin's `reason` lives in `metadata.reason`), timestamp. |
| `GET /referrals/:referralId` | patient (own, or guardian with `?patientProfileId=`), referring doctor, current target doctor, admin | query: `patientProfileId?` | Issue #307 — one referral row, including `status`, `expiredAt`, `expiredReason`, `cancelledReason` and `resultingAppointmentId`; `snapshotNotes` is returned in readable form. Everyone else receives `404`; registered after `/incoming`, `/mine`, `/created` and `/admin/*` so those routes keep matching. Successful reads are recorded in the PHI access log. |

## Facilities (`/facilities`) — `backend/src/modules/facilities`

Issue #127: each facility publishes its own price list so an order can be
priced from what the facility actually charges instead of an amount typed by
the doctor. Prices are **versioned by `effectiveFrom` and append-only** — a
new price supersedes the old one for future pricing, and history (including
the version an existing intent was priced from) is never rewritten. Amounts
are integer strings of the asset's smallest unit (stroops for native XLM) and
are carried as `BigInt` end to end. A facility with no published price is
"price on request", never a zero charge.

| Method & path | Auth | Body / query | Notes |
|---|---|---|---|
| `GET /facilities/eligible` | none | query: `type` (`lab`\|`pharmacy`) **or** `capabilityType` (`lab_test`\|`medication_dispense`) — one of the two required; plus `detail?`, `near=lat,lng`, `radiusKm?`, `openNow?` (`true` limits to facilities confirmed open at `at` in their own time zone; facilities with no hours are excluded only when `openNow=true`), `accessible?` (issue #521 — comma-separated `stepFree`\|`accessibleToilet`\|`accessibleParking`\|`hearingLoop`; every named attribute must be explicitly `true`, "unknown" and `false` both excluded), `limit?` (1–200, default 50), `catalogItemCode?`, `asset?` (default `native`), `at?` (ISO-8601), `q?` (2–100 chars, case-insensitive substring match on name — issue #526), `sort?` (`distance`\|`price`, default `distance` — issue #523; `price` requires `catalogItemCode`, 400 otherwise) | Qualified facilities, each with the price in force at `at` (default now) for `catalogItemCode`. Sorted ascending by straight-line distance from `near` by default (Phase 5 issue #74 — indexed bounding box + in-SQL haversine, default radius 50 km when `near` is given without `radiusKm`), or by `sort=price`: cheapest first, price-on-request facilities last, ties broken by distance then id — ordered and `limit`-ed in the DB query itself, not re-sorted in memory, so `limit` returns the cheapest N rather than the nearest N (issue #523). `q` matches the facility name case-insensitively (trigram-indexed `FacilityProfile_name_trgm_idx`, `%`/`_` escaped) and combines with every other filter without ever widening capability matching — a name match can never surface an otherwise-ineligible facility (issue #526). Shape: `{ facilities: [{ facilityId, name, type, address, distanceKm, openingHours, timeZone, contactPhone, stepFreeAccess, accessibleToilet, accessibleParking, hearingLoop, priceOnRequest, price: { amountStroops, effectiveFrom } \| null }] }` (issue #520 adds `openingHours` and IANA `timeZone`; `openingHours: null` is "hours unknown"; issue #522 adds the facility's public `contactPhone`, E.164 or `null`; issue #521 adds the four accessibility attributes, each `true`\|`false`\|`null` — `null` is "unknown" and is never defaulted to `false`). `price: null` + `priceOnRequest: true` is the documented "price on request" state; `distanceKm` is null when no `near` was given or the facility registered no coordinates — such facilities are **never dropped**, they sort last (or first under `sort=price` ties, by id). Public: patients compare prices before signing in. Capability matching (issue #14, PRD FR-13) is unchanged and still **fail closed** — only facilities of `type` holding the matching `FacilityCapability` are listed, and a query with neither `type` nor `capabilityType` is a `400` (no unqualified directory). `radiusKm` without `near` → 400. **The patient's `near` point is never stored or logged** — it reaches SQL only as a bind parameter, and the response carries per-facility distances, never the query point. |
| `GET /facilities/:facilityId/prices` | none | query: `catalogItemCode?`, `asset?` | The facility's full price history, newest first: `{ prices: [{ id, facilityId, catalogItemCode, asset, amountStroops, effectiveFrom, createdAt }] }`. Public. |
| `GET /facilities/me/prices` | facility | query: `catalogItemCode?`, `asset?` | Same shape, scoped to the caller's own facility profile (resolved from the access token, so there is no client-supplied id to forge). |
| `POST /facilities/me/prices` | facility (verified email) | `{ catalogItemCode, amount, asset?, effectiveFrom? }` | Publishes a new version. `amount` is a positive integer string of smallest units (decimals/exponents rejected); `asset` defaults to `native`; `effectiveFrom` defaults to now and may be in the future to schedule a price. `201` with the created version. `409` if that item/asset already has a version with the exact same `effectiveFrom`; `403` for a facility that isn't the caller's. Writes a `FacilityPrice` audit event (`facility_price.created`) in the same transaction. |
| `POST /facilities` | admin | `{ email, password, name, type, capabilities: [{ capabilityType, detail? }], contactPhone? }` | Creates a facility account (issue #14, PRD OQ-2 — the only creation path; `POST /auth/signup` refuses `facility`). One transaction: `User` (role `facility`, admin-set initial password ≥ 8 chars, `emailVerifiedAt` set since the provider (#17) can't mail a link), `FacilityProfile`, `FacilityCapability` rows, and a `facility.created` `AuditEvent` (ids/counts only). Capabilities must match `type` (`lab` ↔ `lab_test`, `pharmacy` ↔ `medication_dispense`); `detail` is free text (no controlled vocabulary yet). `201` with `{ id, userId, name, type, capabilities, createdAt }` — never the credential. `400` on a type/capability mismatch or empty payload, `409` on a duplicate email. |

Orders: `POST /orders/consultations/:consultationId/{prescriptions,lab-orders}`
accept **either** a manual `amountStroops` **or** a `catalogItemCode` priced
from this list — exactly one, never both. With `catalogItemCode`, the intent
snapshots the amount in force at issuance plus the code, so publishing a new
price later cannot re-price an existing intent; a missing price fails the
issuance with `422 { code: 'PRICE_ON_REQUEST' }` and writes no order.

**Admin capability management (issue #320)**

`POST /facilities/:facilityId/capabilities` — Admin only. Add a capability to a facility. Body: `{ capabilityType, detail? }`. Returns `{ id, capabilityType, detail }`. Records a `FacilityCapability.added` audit event.

`DELETE /facilities/:facilityId/capabilities/:capabilityId` — Admin only. Remove a capability from a facility. Records a `FacilityCapability.removed` audit event.

**Price-item retirement (issue #321)**

`POST /facilities/me/prices/retire` — Facility owner only. Retire a catalog item from the price list from a given date onward. Body: `{ catalogItemCode, effectiveFrom?, asset? }`. Append-only: inserts a new retired row; existing intents and price history are unaffected. Returns the new price-list item row. Issues priced against the item before retirement keep their snapshot amount.

**Patient fulfillment list (issue #323)**

`GET /pharmacy-orders/orders/:orderId/fulfillments?orderType=prescription|lab_order` — Patient (or admin). Lists all fulfillment records for one of the patient's orders. Patients can only list their own orders (ownership verified). Returns `{ records: FulfillmentRecord[] }`.

## Payments (`/payments`) — `backend/src/modules/payments`

Phase 5.5 (custodial v1 — `docs/adr/0004-custodial-payments-v1.md`):
`POST /payments/wallet-link` (facility, sets its Stellar payout address),
and admin-gated `GET /payments/intents/:id` plus
`POST /intents/:id/{fund,release,refund}`. Intents are created only as part
of order issuance and carry a typed `Prescription`/`LabOrder` FK. Amounts
are in the smallest unit of `assetCode` (issue #79); the allowed assets are
an environment allowlist (`PAYMENT_ASSETS`, testnet XLM + USDC by default).
Release/refund are triggered automatically from the durable order transitions (issues #83/#84, see below); the admin endpoints remain audited overrides.

`POST /payments/intents/:id/prepare` (patient, verified email; issue #80)
owns the caller's intent in the service — someone else's intent is `404`.
It requires a verified `PatientWalletLink` (`409 WALLET_NOT_LINKED`) and a
linked facility payee (`409 FACILITY_WALLET_NOT_LINKED`), checks an issued
asset's payee trustline (`409 PAYEE_TRUSTLINE_MISSING`), then builds and
simulates the patient-as-payer `create_escrow`. It returns the intent plus
`{ xdr, txHash, expiryLedger }` and moves the intent to `awaiting_signature`;
re-preparing while live returns the same transaction, and an expiry sweep
moves stale prepared intents back to `created`. Against `@docforum/escrow-sdk`
0.2.0 the real prepare call does not exist, so this returns
`503 ESCROW_SDK_PREPARE_UNSUPPORTED` until issue #32 lands.

Automatic settlement (issues #83/#84): when an order reaches the
facility-derived `fulfilled` state, or is rejected with nothing dispensed, or
a lab order expires unfulfilled, the order module publishes
`order.fulfilled` / `order.rejected` / `order.expired` **in the transaction
that performs the transition**. The transactional-outbox worker then settles
the intent (SDK `release` or `refund`) with bounded retries and backoff, and
writes `escrowed -> released|refunded` with an audit event
(`settlementSource: automatic`). Delivery is at least once; the conditional
intent update makes a duplicate delivery a no-op, and a release/refund race
commits locally at most once. An SDK `NotFunded` response is terminal: the
intent becomes `failed` with a `payment_intent.settlement_not_funded` audit
row, for operator reconciliation, rather than retrying forever. Refund
completion also creates an in-app `payment_refunded` notification for the
patient. `POST /payments/intents/:id/{release,refund}` remains an audited
admin override. No new endpoint is introduced by this path.

**Funding is idempotent (issue #24).** `POST /payments/intents/:id/fund`
claims the intent `created -> funding` with a conditional database update
before calling the escrow contract, so of N concurrent fund requests exactly
one reaches the chain and the rest get `409` (no escrow is created for them).
A failed chain call returns the intent to `created` so it can be retried; an
intent left in `funding` means a crash between the chain call and the status
write and must be resolved with `npm run reconcile:escrows` (read-only report
first, then `--adopt` or `--abandon`), never by calling fund again. The
admin history filter accepts `status=funding`.

Payout-wallet cool-down (issue #328): a facility's `POST /payments/wallet-link`
re-link returns the new link with a future `effectiveAt`. It becomes the
escrow payee only after `WALLET_LINK_COOLDOWN_HOURS` (default 24). Until then,
fund and prepare use the previously effective address. The first-ever
facility link and patient links are immediate. A facility whose only link is
still cooling down gets `409 WALLET_LINK_COOLDOWN` on fund/prepare, and a
release whose recorded payee is only a not-yet-effective link is refused with
the same code. `GET /payments/wallet-link` returns the active link including
`effectiveAt`.

| Method & path | Auth | Query | Notes |
|---|---|---|---|
| `GET /admin/payments/wallet-links/pending` | admin | — | `{ items }` of facility payout changes still inside their cool-down, soonest first: `id`, `facilityId`, `facilityName`, `newStellarPublicKey`, `previousStellarPublicKey`, `linkedAt`, `effectiveAt`. |

## Orders (`/orders`) — `backend/src/modules/orders`

Verified doctors can create a consultation with `POST /orders/consultations` (`appointmentId`, optional `outcome` and `notes`) — the same write as `POST /consultations` plus the verified-doctor gate, so all of its one-per-appointment/encryption/audit rules apply. Issue a prescription with `POST /orders/consultations/:consultationId/prescriptions` (`facilityProfileId`, and `items`), or a lab order with `POST /orders/consultations/:consultationId/lab-orders` (`facilityProfileId`, `testType`, optional `urgency` and `notes`). Either route takes **exactly one** of a positive integer `amountStroops` (manual price) or a `catalogItemCode` (facility price list, issue #127) — the resolved amount and the code are snapshotted on the payment intent. Issuance creates its payment intent in the same transaction. Corrections create superseding immutable orders: a created intent moves to the correction; an escrowed intent remains linked to the original and is handled by the existing admin refund action.

### Lab result attachment (Phase 5, issue #16 — `docs/adr/0018`)

| Endpoint | Auth | Body | Notes |
|---|---|---|---|
| `POST /orders/lab-orders/:labOrderId/result` | facility (the order's own facility only) | the raw file, `Content-Type: application/pdf` \| `image/png` \| `image/jpeg` | Stores the file in private object storage and creates the order's `LabResult`. The bytes must match the declared type (`415 LAB_RESULT_UNSUPPORTED_TYPE` / `LAB_RESULT_CONTENT_MISMATCH`). Size limit `LAB_RESULT_MAX_BYTES`, default 10 MiB (`413 LAB_RESULT_TOO_LARGE`). Empty body: `400`. Create-once: `409 LAB_RESULT_ALREADY_ATTACHED`. A superseded order: `409 LAB_ORDER_SUPERSEDED` (attach to the correction). Any other facility gets `404`, the same as a missing order. `201` with `{ id, labOrderId, fulfillingFacilityId, contentType, byteSize, abnormality, acknowledgement, createdAt }`; `?abnormality=normal|abnormal|critical` (default `normal`, issue #72) is the facility's judgement, and abnormal/critical opens an acknowledgement task for the ordering doctor (see the `/lab-results` rows below). The storage key is never returned. Writes a `lab_result.attached` audit event. Does not change the order or its fulfillment status. No storage configured on the server: `503 OBJECT_STORAGE_NOT_CONFIGURED`. |
| `GET /orders/lab-orders/:labOrderId/result` | patient (own order), ordering doctor, fulfilling facility | — | The file itself, as `Content-Disposition: attachment`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`. Anyone else, including admins: `404`, the same as a missing order. No result yet: `404 LAB_RESULT_NOT_FOUND`. Each read is recorded in the PHI access log (`entityType: 'LabResult'`). |
| `GET /orders/lab-orders/:labOrderId/result` | patient (own order), ordering doctor, fulfilling facility; active guardian with `?patientProfileId=` | query: `patientProfileId` (uuid, optional) | Issue #305: naming a dependent downloads that dependent's result file with `resolveActingProfile` authorisation; `403 GUARDIANSHIP_INACTIVE` after revocation/majority, `404` for an unrelated profile. The access log names the guardian as viewer and uses detail `lab result file download (guardian)`. |
| `POST /lab-results/:labResultId/acknowledge` | doctor (the ordering doctor only) | — | Acknowledges an `abnormal`/`critical` result once via a conditional UPDATE. `200` with the acknowledgement row; a repeat is `409`. Anyone else (including another doctor) gets the same `404` as a missing task. Writes a `lab_result.acknowledged` audit event. |
| `GET /lab-results/unacknowledged` | doctor, admin | `limit` (1–100, default 50) | Doctors see their own outstanding tasks; admins see the escalation queue (everything escalated or past its deadline). Items carry `labResultId`, `labOrderId`, `orderingDoctorId`, `severity`, `escalationDueAt`, `escalatedAt`, `overdue` (derived from the deadline) and `createdAt`. |

## Medications (`/medications`) — `backend/src/modules/medications`

| Method & path | Auth | Body | Notes |
|---|---|---|---|
| `GET /medications?q=` | access token, any role | — | Autocomplete over the controlled medication vocabulary (issue #69). `q` is 2–100 characters, `limit` defaults to 20 (max 50). `200 { medications: [{ id, displayName, genericName, strength, form, route, externalCode }] }`; `displayName` is exactly what an issued prescription item will snapshot. `400 MEDICATION_QUERY_TOO_SHORT` below two characters (the trigram index is not selective enough to be worth it). Authenticated but not role-restricted: the catalog is public reference data, not PHI. |

Prescription items accept `medicationId` (from this endpoint) **or**
`drugName` (an unlisted medication), never neither. With `medicationId` the
catalog row's display name is snapshotted into the item and the item is not
flagged; with `drugName` the text is kept verbatim and
`flaggedForPharmacistReview` is set, so a pharmacy can tell an unlisted
medicine from a catalog one. An unknown `medicationId` is a `400` before any
row is written. The snapshot is never re-derived from the catalog afterwards.

## Admin success metrics (`/admin/metrics`) — `backend/src/modules/metrics`

`GET /admin/metrics?from=<RFC3339>&to=<RFC3339>` is admin-only. Both parameters must include a timezone offset; they are normalized to UTC and form a half-open interval. The requested range may not exceed 366 days. The response contains aggregate no-show rate and mean booking lead time where at least five completed/no-show appointments qualify. Smaller cells are returned with `status: "suppressed"` and null values. Symptom-to-order, referral completion, and fulfillment-within-N metrics are currently returned with `status: "not_yet_available"`. See [`success-metrics.md`](../success-metrics.md) for formulas and exclusions.

## Audit trail (`/admin/audit-events`) — `backend/src/modules/audit`

Phase 8, issue #43. Every response carries an `X-Request-Id` header: a
well-formed inbound `X-Request-Id` (8–128 chars of `[A-Za-z0-9._:-]`) is
kept, anything else is replaced with a UUID. Audit events store it, so an
event can be traced to the request (and logs) that caused it.

| Method & path | Auth | Notes |
|---|---|---|
| `GET /admin/audit-events` | admin | Newest first. Query: `entityType`, `entityId` (requires `entityType`), `actorUserId`, `from` / `to` (ISO-8601 date or date-time, inclusive), `limit` (1–200, default 50), `cursor`. Unknown parameters are `400`. Returns `{ items, nextCursor }`; pass `nextCursor` back as `cursor` for the next page (`null` = last page). |

Item shape: `{ id, actorUserId, actorRole, entityType, entityId, action,
fromState, toState, requestId, metadata, createdAt }`. `metadata` is a small
flat map of ids/codes (never personal data). Ordering is
`(createdAt DESC, id DESC)` and the cursor is a keyset position on that
pair, so paging never skips or repeats an event; events written after a scan
started appear at the front of a new scan, not mid-way through the old one.
`400 INVALID_CURSOR` for a malformed cursor; `400` if `from` is after `to`.

Recorded today: `appointment.booked` (both the direct booking and the
referral-origin booking the accept produces — the `origin` metadata tells
them apart), `doctor.verification_status_changed`,
`payment_intent.{funded,released,refunded}`, `consultation.closed`,
`prescription.issued`, `lab_order.issued`, `referral.accepted`,
`referral.declined`, `referral.reassign`, `referral.cancel` — see
ARCHITECTURE.md §4.10. There is no write or delete
endpoint, and the table rejects UPDATE/DELETE in the database.

Payment actions (`POST /payments/intents/:id/{fund,release,refund}`) now
return `409` when the intent changed state concurrently between the check
and the write (previously the second write silently overwrote the first).

### Payment history and facility ledger (Phase 5.5, issue #90)

| Method & path | Auth | Query | Notes |
|---|---|---|---|
| `GET /payments/mine` | patient | `status`, `from`, `to`, `limit`, `cursor` | Lists only the caller's payment intents, newest first. |
| `GET /payments/facility/ledger` | facility | `status`, `from`, `to`, `limit`, `cursor` | Lists only the caller facility's intents and includes SQL-aggregated lifecycle totals. |
| `GET /payments/facility/ledger.csv` | facility | `status`, `from`, `to` | Issue #329. The same rows and order as the ledger, as a streamed `text/csv` download (`attachment; filename="facility-ledger.csv"`). Columns: `date,intent_id,status,asset,amount_smallest_unit,amount,transaction_hash`. Cells starting with `=`, `+`, `-`, `@`, tab or CR are prefixed with `'` (formula-injection guard). `limit`/`cursor` are rejected (`400`): the export covers every matching row. |

`limit` defaults to 50 and is capped at 100. `from` and `to` are inclusive
ISO-8601 dates or date-times; `status` is one of `created`, `escrowed`,
`released`, `refunded`, or `failed`. The opaque `nextCursor` can be passed
as `cursor`; ordering is stable by `(createdAt DESC, id DESC)`. Facility
totals apply the date filters but intentionally remain split across all
three summary statuses even when the row list has a `status` filter.

Rows include `orderType`, `orderId`, lifecycle status, amount, and the
contract/escrow/transaction references needed for an explorer link. Stroop
amounts and escrow ids are decimal strings. The current schema supports
native XLM only, so `asset` is `{ "type": "native", "code": "XLM" }`.
`refundAfter` is currently `null`: this custodial v1 contract path does not
set an on-chain refund deadline, and the schema has no such field. No
clinical order details are exposed. The facility totals object contains
`escrowed` (pending in escrow), `released`, and `refunded` sums, each as a
BigInt-safe decimal string.
## Patients (`/patients`) — `backend/src/modules/patients`

| `GET /patients/me` | patient | Authenticated patient. Returns caller's profile with strong `ETag` matching `version`. Refuses anonymized profiles (404). |
| `PATCH /patients/me` | patient | Authenticated patient. Body `{ fullName?, dateOfBirth? }`. Requires `If-Match` header with current version (428/412). Executes single conditional UPDATE on version and anonymizedAt null. |

### Dependents (Phase 8, issue #42 — `docs/adr/0011`)

| Method & path | Auth | Body | Notes |
|---|---|---|---|
| `POST /patients/me/dependents` | patient, verified email | `{ fullName, dateOfBirth: 'YYYY-MM-DD' }` | Creates a **new** dependent profile (no login) with you as guardian. `201 { id, fullName, dateOfBirth, guardianSince }` — `id` is the dependent's `patientProfileId` for booking. Strict body: any other field (e.g. `patientProfileId`, `userId`) is `400` — an existing profile can never be linked. `400 DEPENDENT_NOT_A_MINOR` at or over `AGE_OF_MAJORITY_YEARS` (default 18); `400` for a future/invalid date. |
| `GET /patients/me/dependents` | patient | — | Your **active** dependents only (not revoked, still under the age of majority), oldest guardianship first. Never another guardian's. |

Guardian access ends automatically on the dependent's majority birthday
(00:00 UTC): they drop out of the list and booking for them returns
`403 GUARDIANSHIP_INACTIVE`. Their profile and appointments are kept. There's
no revoke endpoint in v1 (the model's `revokedAt` is honoured everywhere;
guardian/admin revocation is a follow-up).

### Data export — right of access (Phase 8, issue #40)

| Method & path | Auth | Notes |
|---|---|---|
| `POST /patients/me/export` | patient | Starts an export of the **caller's own** data. `202` with the export status object and a `Location: /patients/me/export/:id` header. If one is already `pending`/`processing`, returns that one instead of queuing a second. No body is read — there is no way to name another patient. |
| `GET /patients/me/export/:id` | patient (owner) | Status object (below). `404` for an id that isn't the caller's — the same response as one that doesn't exist. |
| `GET /patients/me/export/:id/download` | patient (owner) | Streams the bundle as `application/json` (`Content-Disposition: attachment`, `Cache-Control: no-store`), from object storage when configured or the Postgres chunk fallback when `OBJECT_STORAGE_DRIVER=none` (issue #514; the object key is never exposed). `409 EXPORT_NOT_READY` while pending/processing/failed; `410 EXPORT_EXPIRED` at or after `expiresAt`, even before the cleanup job has run. |

Doctors and admins get `403` on all three — there is no on-behalf-of export.

Status object:

```json
{
  "id": "uuid",
  "status": "pending | processing | ready | failed | expired",
  "schemaVersion": 1,
  "createdAt": "…", "startedAt": "…", "generatedAt": "…", "expiresAt": "…",
  "sizeBytes": 12345,
  "failure": null,
  "downloadUrl": "/patients/me/export/<id>/download"
}
```

`downloadUrl` and `sizeBytes` are non-null only while `ready`. A failed
export reports `failure: { code: 'SECTION_FAILED', section: '<name>' }` (or
`GENERATION_FAILED` / `GENERATION_TIMEOUT`, with `section: null`) — request a
new export to retry. Generation is asynchronous; poll the status object.

Bundle (`schemaVersion` 1):

```json
{
  "format": "docforum.patient-export",
  "schemaVersion": 1,
  "exportId": "uuid",
  "generatedAt": "ISO-8601",
  "sections": {
    "account":      { "version": 1, "items": [{ "id", "email", "phone", "role", "emailVerifiedAt", "createdAt", "updatedAt" }] },
    "appointments": { "version": 1, "items": [{ "id", "status", "origin", "slot": { "startTime", "endTime" }, "doctor": { "id", "fullName" }, "createdAt", "updatedAt" }] },
    "payments":     { "version": 2, "items": [{ "id", "prescriptionId", "labOrderId", "status", "amount", "assetCode", "facility": { "id", "name" }, "escrowId", "stellarTxHash", "sorobanContractId", "createdAt", "updatedAt" }] },
    "profile":      { "version": 1, "items": [{ "id", "fullName", "dateOfBirth", "createdAt", "updatedAt" }] }
  }
}
```

Sections are sorted by name; new modules add sections (ARCHITECTURE.md §3.1)
without changing the envelope. `amount`/`escrowId` are strings (bigint),
and `amount` is in the smallest unit of `assetCode` (payments section
version 2 — issue #79; version 1 used `amountStroops`). No password hash,
tokens, throttle state or platform secrets are ever included.

Exports stay downloadable for `PATIENT_EXPORT_TTL_HOURS` (default 24), then
the cleanup job deletes the stored bundle. Other knobs: `PATIENT_EXPORT_PAGE_SIZE`,
`PATIENT_EXPORT_CHUNK_BYTES`, `PATIENT_EXPORT_WORKER_INTERVAL_SECONDS`,
`PATIENT_EXPORT_CLEANUP_INTERVAL_SECONDS`, `PATIENT_EXPORT_STALE_AFTER_SECONDS`,
`PATIENT_EXPORT_MAX_ATTEMPTS` — see `backend/src/config/sections/patientExport.ts` and
`backend/src/jobs/README.md`.

## Notifications (`/notifications`) — `backend/src/modules/notifications`

All endpoints require an access token. Notification queries and mutations are
scoped to the authenticated user; another user's notification id returns `404`.

| Method & path | Auth | Query/body | Notes |
|---|---|---|---|
| `GET /notifications` | any authenticated user | `unread=true|false`, `limit` (1–100, default 50), `cursor` | Newest first, keyset-paginated by `(createdAt, id)`. Returns `{ items, nextCursor }`; malformed cursors return `400 INVALID_CURSOR`. |
| `GET /notifications/unread-count` | any authenticated user | — | Returns `{ count }`. |
| `POST /notifications/:id/read` | any authenticated user | — | Marks the caller's notification read; repeating the request is idempotent. |
| `POST /notifications/read-all` | any authenticated user | — | Marks all caller-owned unread notifications read; returns `{ updated }`. |

Notification payloads are validated against the typed catalogue and contain
opaque entity identifiers only, never clinical details. Registered email/SMS
adapter failures do not fail the persisted in-app notification. Provider
integration and callbacks remain pending the provider decision in issue #17.

`GET /notifications/stream` (issue #97) delivers to a user's streams on every
backend instance (issue #330). Events: `notification` with
`data: { id, type }` and `id:` set to the notification id (ids only, so fetch
the notification through `GET /notifications`); `resync` (no ids) when the
instance's fan-out listener has reconnected and events may have been missed,
so the client should refetch its inbox; and `token-expired`. `/health/ready`
reports the listener as `checks.notifications` without failing readiness.

The machine-readable OpenAPI 3.1 contract is generated by `backend/scripts/gen-openapi.mjs`, committed as `backend/openapi.json`, checked for drift in CI, and served at `GET /openapi.json` outside production. Provider callbacks are `POST /notifications/webhooks/postmark` and `POST /notifications/webhooks/twilio`; both require the configured timestamped signature and never expose clinical payloads.

## Outbox administration (`/admin/outbox`) — `backend/src/events`

| Method & path | Auth | Query | Notes |
|---|---|---|---|
| `GET /admin/outbox/dead-letters` | admin | `limit` (1–100, default 50) | Returns dead-letter metadata only: id, type, attempts, stable error code, creation and dead-letter timestamps. Event payloads are never exposed. |

Outbox events are published within the transaction for the domain change and
delivered after commit. Delivery is at least once; handlers must be idempotent.
Booking confirmation, order fulfillment/rejection/expiry (issues #83/#84) are
the producers; failed events retry with bounded backoff, dead-letter after five attempts.

## Pharmacy orders (`/pharmacy-orders`) — `backend/src/modules/pharmacy-orders`

Item-level (partial) fulfillment — Phase 5 issue #73, see
`ARCHITECTURE.md` §5.3.

| Method & path | Auth | Body | Notes |
|---|---|---|---|
| `POST /pharmacy-orders/fulfillments` | patient or admin (verified email) | `{ orderType, orderId, facilityId, orderItemIds? }` | Routes items to a facility: one `FulfillmentRecord` + one `FulfillmentItem` per item. Omit `orderItemIds` to route every item; pass only the remaining items to split a partially dispensed order across a second facility. `409` if any requested item was already dispensed elsewhere, `400` if an item doesn't belong to the order. |
| `GET /pharmacy-orders/fulfillments/:id` | owning facility or admin | — | Record + item rows. Patients are excluded until Phase 4 links `PatientProfile` to orders (known gap, `ARCHITECTURE.md` §6.2). |
| `PATCH /pharmacy-orders/fulfillments/:id` | owning facility (verified email) | `{ status: 'in_progress'\|'rejected' }` | `fulfilled` is **not settable** — it is derived from the record's dispensed items. Hard rule 5: a facility may only ever write records it owns (`403` otherwise). |
| `PATCH /pharmacy-orders/fulfillments/:id/items/:itemId` | owning facility (verified email) | `{ status: 'dispensed'\|'unfulfilled', quantityDispensed? }` | The only path to `dispensed`. One-shot (`409` on replay) and race-safe: the `(orderType, dispensedKey)` unique index makes a second facility's dispense of the same item a `409`, even under concurrency (`backend/tests/integration/fulfillment.test.mts`). After each item change the record status and the order-level status are re-derived. |
| `GET /pharmacy-orders/orders/:orderId/fulfillment-status?orderType=` | the order's patient (or active guardian), issuing doctor, routed facility, admin; `404` for anyone else | — | Derived order state: `{ totalItems, dispensedItems, status: 'issued'\|'partially_fulfilled'\|'fulfilled' }`. Computed from item rows — never a hand-set flag. |

Payment release rule (documented in `ARCHITECTURE.md` §5.3): partial
fulfillment never releases escrow — release eligibility requires the
order to derive `fulfilled`. Release itself is still admin-triggered
(ADR 0004 v1).

### Account deletion (Phase 8, issue #41)

| Method & path | Auth | Body | Notes |
|---|---|---|---|
| `DELETE /patients/me` | patient | `{ password }` | **Deletes the caller's account** (Phase 8, issue #41 — `docs/adr/0010`). `204 No Content`. Irreversible. |

What deletion does: the login identity and profile are **anonymised in
place** — email becomes `deleted+<userId>@deleted.invalid` (so the original
address is free to sign up again, as a new empty account), phone/DOB are
cleared, the name becomes `Deleted patient`, the password becomes unusable,
verification tokens and the address's login-throttle bucket are deleted.
**Appointments and payment records are kept unchanged** (clinical and
financial records; see the ADR's retention table), still linked to the
anonymised profile.

Errors: `400` without a `password`; `403 PASSWORD_CONFIRMATION_FAILED` for a
wrong one; `403` for non-patient roles. Wrong confirmations count against the
account's login throttle (issue #35), so repeated guesses get `429` with
`Retry-After`. Not gated on email verification — an unverified account can
delete itself.

Idempotent: a repeat request from the same (still unexpired) access token
returns `204` and changes nothing; concurrent requests anonymise once.

After deletion: login and `/auth/refresh` return `401`. The access token is a
stateless JWT and stays syntactically valid until its 15-minute TTL ends (no
revocation list yet, issue #18), but every patient route returns `404` for
it and booking/payment routes return `403 EMAIL_NOT_VERIFIED`. Clients should
discard their tokens on `204`.

A guardian who deletes their account (issue #42, `docs/adr/0011`) has every
guardianship revoked in the same transaction; their dependents' profiles and
appointments are untouched, and the revoked rows are kept as the access
record.

A scheduled purge later hard-deletes deleted accounts that have **no**
retained records, `ACCOUNT_PURGE_GRACE_HOURS` (default 24) after deletion.

## Feature flags (`/me/flags`, `/admin/feature-flags`) — `backend/src/modules/flags`

Phase 8, issue #132 (model: ARCHITECTURE.md §4.14).

| Endpoint | Who | Body | Notes |
|---|---|---|---|
| `GET /me/flags` | any authenticated user | — | `{ flags: { "<key>": boolean } }` — every known flag evaluated for the caller. Unknown/erroring flags read as `false`; it never fails because of a flag. |
| `GET /admin/feature-flags` | admin | — | `{ items: [{ key, description, enabled, rolloutPercent, allowRoles, allowUserIds, updatedAt }] }`, read straight from the database. |
| `PATCH /admin/feature-flags/:key` | admin | any of `{ description?, enabled?, rolloutPercent? (0–100), allowRoles?, allowUserIds? }` | Creates the flag if it doesn't exist (key: lowercase dotted segments, ≤ 64 chars). `400` for an invalid key/body or unknown field. Writes an `AuditEvent` (`feature_flag.created` / `feature_flag.updated`, `entityType: 'FeatureFlag'`) in the same transaction. |

Evaluation: off if `enabled` is false; on if the user id is in `allowUserIds`; off if `allowRoles` is non-empty and excludes the user's role; otherwise on when the user's sticky hash bucket is below `rolloutPercent`. Flags are cached in memory (`FEATURE_FLAG_CACHE_TTL_SECONDS`, default 15); a change is visible at once in the process that handled it.

`POST /payments/intents/:id/prepare` is behind `payments.wallet_funding` (seeded **off**): while it's off for the caller it returns `403` with `code: "FEATURE_DISABLED"`.

## Not yet implemented

Facility price lists themselves shipped with issue #127 (`/facilities`,
above); the remaining facility-admin surface is still pending. `patients`
and `prescriptions` now have routes — see the Patients section above and
Prescriptions below.

## Escrow chain events (/admin/payments/escrow-events)

Admin-only read endpoint. Optional state filter accepts pending, matched, or unmatched; limit is 1–200 (default 50). It returns persisted Soroban events and per-contract cursors. Unmatched release/refund events produce a high-severity structured log, an optional JSON POST to ESCROW_EVENT_ALERT_WEBHOOK_URL, and an unmatched row visible here. A retention-window failure sets catchupError on the corresponding cursor; operators must reconcile the gap before changing the configured start ledger.

Pagination (issue #327): events are ordered newest first (`detectedAt` desc, then `id` desc). Pass the response's `nextCursor` back as `?cursor=` to fetch the next page; `nextCursor` is `null` on the last page, and a malformed cursor is `400 INVALID_CURSOR`. `cursor` combines with `state`. An event with no matching payment intent is flagged by `state: unmatched` with `paymentIntentId: null` and `alertedAt` set; `pending` events are not yet judged.

## OpenAPI specification

A machine-readable OpenAPI 3.1 specification is available at [`backend/openapi.json`](../../backend/openapi.json), regenerated by [`backend/scripts/gen-openapi.mjs`](../../backend/scripts/gen-openapi.mjs) and checked for drift in CI. The `@docforum/api-client` package's types (`packages/api-client/src/types.ts`) are generated from that spec by [`packages/api-client/scripts/generate.mjs`](../../packages/api-client/scripts/generate.mjs) — run `npm run generate` in `packages/api-client`, which CI drift-checks the same way — and `packages/api-client/src/client.ts` is a thin, hand-written fetch wrapper over those types.
