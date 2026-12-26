# ADR 0020: Dependent At-Majority Account Claim Flow

Status: Proposed (issue #500). Becomes Accepted when the implementing PR merges.

## Context

[ADR 0011](0011-guardian-dependent-profiles.md) and PRD §8.2.5 establish that a
dependent is a `PatientProfile` with `userId = null` and a mandatory
`dateOfBirth`, linked to a guardian `User` through `Guardianship`. Guardian
access ends automatically at `00:00 UTC` on the dependent's majority birthday,
evaluated at request time by
`backend/src/modules/patients/services/majority.ts` (`isMinor` / `majorityDate`)
against `config.patients.ageOfMajorityYears` (default `18`, configurable for
jurisdictions where the age of majority differs, e.g. 16, 19, or 21).

Once the dependent reaches majority, `resolveActingProfile` refuses the
guardian with `403 GUARDIANSHIP_INACTIVE`, and `GET /patients/me/dependents`
drops the profile. Because the dependent still has `userId = null` and no
login credentials, their consultations, referrals, prescriptions, lab orders,
and lab results remain preserved on `PatientProfile` but unreachable by the
now-adult patient.

This ADR decides how a dependent claims their `PatientProfile` as their own
authenticated account without building the endpoints or schema yet.

## Options considered

### Option 1: Guardian-initiated invite to an email the dependent controls

The guardian (who created and managed the dependent profile) initiates a claim
invite naming an email address controlled by the dependent. The API sends a
short-lived, single-use claim token to that email. The dependent opens the
link, sets a password meeting the platform password policy, and binds a new
`User` (`role: 'patient'`, `emailVerifiedAt` set upon token redemption) to the
existing `PatientProfile`.

- **Identity-assurance level:** **Low-to-medium (delegated assertion + email possession).**
  Redemption proves control of the invited email address, and relies on the
  guardian naming the right person. That matches ADR 0011's v1 trust model,
  where guardianship itself is self-asserted because the guardian created the
  profile. Its weakness is availability and trust at transition: if the
  guardian deleted their account (ADR 0010), is unreachable, or refuses to
  cooperate, the dependent cannot claim their profile through this path alone.
- **What history the new account sees:** All records already linked to
  `PatientProfile.id` (past appointments, intakes, consultations, referrals,
  prescriptions, lab orders, lab results, payment intents, and `AccessLog`
  entries showing past guardian reads).
- **What happens to the guardian link:** Any unrevoked `Guardianship` rows for
  that `dependentProfileId` are soft-revoked (`revokedAt = now`) in the same
  transaction as setting `PatientProfile.userId`. The rows are never deleted
  (`ON DELETE RESTRICT`), preserving the record of who had access and when.

### Option 2: Admin-assisted claim with identity check

The now-adult contacts platform support or a clinic/admin operator and completes
an out-of-band identity check (government ID matching `fullName` and
`dateOfBirth`, plus verification of recent visit context). An admin then
issues a single-use claim token to the claimant's verified email address, and
the claimant redeems it to attach their new `User` to the `PatientProfile`.

- **Identity-assurance level:** **High (human-verified identity).**
  Directly verifies the claimant against the profile before exposing clinical
  history, and does not depend on the guardian's cooperation or continued
  account existence.
- **Trade-offs:** Too high-friction and operationally expensive as the *only*
  path when every dependent turning the age of majority would queue for manual
  admin review. Essential as a fallback when a guardian is unavailable or
  uncooperative.
- **What history the new account sees:** Same full `PatientProfile` history.
- **What happens to the guardian link:** Soft-revoked (`revokedAt = now`) in
  the claim transaction; rows preserved.

### Option 3: Self-serve claim with a code

Two variants exist:
- **3a (knowledge-based / profile lookup):** Claimant enters `fullName`,
  `dateOfBirth`, and a clinic/account identifier to trigger a claim.
- **3b (pre-issued recovery/claim code):** A high-entropy one-time code is
  generated when the dependent profile is created (or printed on a clinic
  summary) for the dependent to redeem years later.

- **Identity-assurance level:** **Very low for 3a** (names and dates of birth
  are widely known to family members, peers, and third parties, creating an
  unacceptable PHI takeover risk); **medium for 3b**, if and only if the code
  is high-entropy and kept confidential for up to 18 years — which is
  unrealistic operationally without a re-issuance flow (which collapses back into
  Option 1 or Option 2).
- **What history the new account sees:** Same full `PatientProfile` history.
- **What happens to the guardian link:** Soft-revoked (`revokedAt = now`) on
  claim; rows preserved.

### Summary comparison

| Option | Identity assurance | Works without guardian? | Operational cost | v1 suitability |
|---|---|---|---|---|
| 1. Guardian-initiated email invite | Low-medium (delegated + email control) | No | Low (self-serve) | Good primary path; matches ADR 0011 |
| 2. Admin-assisted with ID check | High (human-verified) | Yes | Medium-high (manual review) | Best fallback for stranded/disputed cases |
| 3. Self-serve with a code | Very low (knowledge) / fragile (long-lived code) | Only if code kept for years | Low, high support churn for lost codes | Rejected |

## Decision

Adopt **Option 1 (guardian-initiated email invite)** as the primary v1 flow,
paired with **Option 2 (admin-assisted claim)** as the fallback when the
guardian is unavailable, deleted (ADR 0010), or disputed.

Key design rules for implementation:

1. **Age-of-majority and jurisdiction consistency.** Claim initiation and
   redemption must read the same `majorityDate(dateOfBirth, config.patients.ageOfMajorityYears)`
   and `isMinor(...)` helper in `backend/src/modules/patients/services/majority.ts`
   rather than hardcoding `18`. Redemption is permitted only once the dependent
   has reached the configured age of majority (`!isMinor(dob, ageOfMajorityYears, now)`),
   or within a configurable pre-majority handoff window if later desired — in
   v1, claim redemption is gated on reaching majority (`!isMinor(...)`) so a
   minor cannot prematurely sever a guardian's access while still under age.
   Guardians (who lose read/write access at majority via `GUARDIANSHIP_INACTIVE`)
   remain permitted to *initiate a claim invite* for an unrevoked, unclaimed
   dependent profile (`userId IS NULL`, `revokedAt IS NULL`) even after the
   majority date, because handing the profile over is the guardian's exit path.
2. **Preventing self-invite and takeover.** Guardian-initiated invites must
   refuse `email` matching the guardian's own `User.email` (case-insensitive)
   and must refuse emails already registered to an existing `User` (`409` or
   generic error without leaking account existence on public routes; on the
   authenticated guardian route, checking email collision with the guardian's
   own address is safe).
3. **One-time atomic binding.** `PatientProfile.userId` is bound via a single
   conditional `UPDATE ... WHERE id = ? AND "userId" IS NULL AND "anonymizedAt" IS NULL`
   inside the claim transaction, alongside creating the new `User`
   (`role: 'patient'`, `emailVerifiedAt: now`), marking the claim token
   `consumedAt = now`, and setting `revokedAt = now` on all unrevoked
   `Guardianship` rows for that `dependentProfileId`.
4. **History visibility.** Because `PatientProfile.id` is unchanged, the new
   account immediately sees its complete clinical record (`appointments`,
   `intake`, `consultations`, `referrals`, `prescriptions`, `labOrders`,
   `labResults`, `payments`) and its `AccessLog` trail (including prior
   guardian-attributed reads). Jurisdiction-specific pre-majority confidentiality
   rules (hiding sensitive adolescent care from guardians before majority)
   remain an open question in PRD §8.2.5 and are not altered by this flow.
5. **Auditability.** Every invite (`dependent.claim_invited`,
   `dependent.admin_claim_invited`) and completed claim
   (`dependent.account_claimed`) writes an `AuditEvent` in the same transaction
   using IDs and `claimMethod` only — never email addresses, names, or tokens.

## Schema and endpoints needed (not built here)

### Schema additions (`backend/prisma/schema/patients.prisma`)

- `DependentClaimMethod` enum: `guardian_invite | admin_assist`
- `DependentClaimToken` model:
  - `id` (`String @id @default(uuid())`)
  - `patientProfileId` (`String`, FK → `PatientProfile.id`, `onDelete: Restrict`)
  - `issuedByUserId` (`String`, FK → `User.id`, `onDelete: Restrict`)
  - `claimMethod` (`DependentClaimMethod`)
  - `targetEmail` (`String`, normalised lowercase)
  - `tokenHash` (`String @unique`, SHA-256 of opaque random token; raw token is emailed once and never stored)
  - `expiresAt` (`DateTime`)
  - `consumedAt` (`DateTime?`)
  - `revokedAt` (`DateTime?`)
  - `createdAt` (`DateTime @default(now())`)
  - Indexes on `[patientProfileId, consumedAt]` and `[expiresAt]`.

### Endpoints (`backend/src/modules/patients`)

| Method & path | Auth | Body / Purpose |
|---|---|---|
| `POST /patients/me/dependents/:patientProfileId/claim-invite` | `patient` (verified email; unrevoked guardian of the profile, even after majority) | `{ email }`. Validates profile is unclaimed (`userId IS NULL`), `email` differs from guardian's own email, revokes any prior unused tokens for that profile, creates a new `DependentClaimToken`, dispatches the claim email, and writes `dependent.claim_invited` `AuditEvent`. |
| `POST /admin/patients/:patientProfileId/claim-invite` | `admin` | `{ email, reason }`. Fallback path after out-of-band identity verification when guardian is unavailable/deleted/disputed. Issues `DependentClaimToken` (`admin_assist`) and writes `dependent.admin_claim_invited` `AuditEvent` (`metadata.reason`). |
| `POST /patients/dependents/claim` | public (rate-limited; throttled) | `{ token, password }`. Validates token (`consumedAt IS NULL`, `revokedAt IS NULL`, `expiresAt > now`), confirms `!isMinor(profile.dateOfBirth, ageOfMajorityYears, now)`, enforces password policy, creates `User` (`role: 'patient'`, `emailVerifiedAt: now`), conditionally sets `PatientProfile.userId` (`WHERE userId IS NULL`), marks token consumed, soft-revokes all `Guardianship` rows (`revokedAt = now`), writes `dependent.account_claimed` `AuditEvent`, and issues access + refresh/CSRF tokens. |

## Consequences

- **No changes to `Guardianship` or `PatientProfile` today:** ADR 0011's
  nullable `PatientProfile.userId` and `Guardianship.revokedAt` already support
  this flow with only the additive `DependentClaimToken` table.
- **Email provider dependency:** Like signup email verification (#34),
  delivering the claim link in hosted environments relies on the email adapter
  (Phase 6, issue #17 / #95).
- **Split into small implementation issues:**
  1. Add `DependentClaimToken` schema + migration.
  2. Implement `POST /patients/me/dependents/:patientProfileId/claim-invite` and `POST /patients/dependents/claim` with concurrency tests (racing claims, already-claimed profile, underage redemption).
  3. Implement `POST /admin/patients/:patientProfileId/claim-invite` fallback and audit coverage.
