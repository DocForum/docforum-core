# ARCHITECTURE_ESSENTIALS.md

Quick-reference only. Full reasoning lives in `ARCHITECTURE.md`. Full product scope in `PRD.md`. If this file and `ARCHITECTURE.md` conflict, `ARCHITECTURE.md` wins and this file is stale — fix it in the same PR.

## Stack (don't relitigate without an ADR in docs/adr/)
- Backend: Node.js + TypeScript + Express/Fastify — **modular monolith**, not microservices.
- DB: PostgreSQL via **Prisma 7** (`backend/prisma/schema/` = source of truth for models, one file per module). v7 has no Rust query engine: the client is built with a driver adapter (`@prisma/adapter-pg` + node-postgres) in `backend/src/db/prisma-client.ts` — bare `new PrismaClient()` throws — and the CLI's datasource URL lives in `backend/prisma.config.ts`, not in the schema. Keep the `prisma-client-js` generator: it still writes to `node_modules/@prisma/client`, so imports and this backend's CommonJS runtime are unchanged (see `docs/adr/0006`). Requires Node >= 20.19.
- Auth: JWT access + refresh, roles = `patient | doctor | facility | admin`. The refresh cookie is `SameSite=None` cross-site, so `/auth/refresh` + `/auth/logout` require an `X-CSRF-Token` header (a per-session token bound into the refresh JWT) and an allowlisted `Origin` — see `backend/src/middleware/csrf.ts`. CORS is an explicit per-environment allowlist (`CORS_ORIGINS`).
- Frontend: React + TypeScript + Vite, React Query + Zustand.
- Video/voice, SMS/email, file storage: **third-party, behind an interface** — never build custom.
- Jobs: keep it simple (cron/interval) until a real job exists; don't pre-install a queue — the transactional outbox in `src/jobs/outbox-events.ts` is the durable dispatch path, not an external queue. Currently started from `src/server.ts`: login-throttle + access-log + idempotency-key prune (`src/server.ts`), patient-export worker/cleanup (`src/jobs/patient-exports.ts`), escrow event poller (`escrow-events.ts`), outbox dispatcher (`outbox-events.ts`), lab-result escalation (`lab-result-escalation.ts`), deleted-account tombstone purge (`account-purge.ts`), prepared-payment expiry (`payment-intents.ts`), referral expiry (`referral-expiry.ts`), unconfirmed-order expiry (`order-expiry.ts`), lab-order expiry (`lab-order-expiry.ts`), follow-up expiry (`follow-up-expiry.ts`), consultation sign-off (`consultation-sign-off.ts`), auth-artifact prune (`auth-token-prune.ts`), read-notification prune (`notification-prune.ts`), and the Postgres LISTEN notification fan-out (`modules/notifications/services`). CI schedules (daily backup restore drill, nightly testnet payments, nightly property tests, 3-hourly PR conflict notifier) are separate; `infra/render.staging.yaml` defines no deploy-level scheduler.
- New module holding patient data? Register a patient-export section (ARCHITECTURE.md §3.1) — right of access must stay complete.
- File storage = **Amazon S3**, private bucket (`docs/adr/0018`, issue #16), only through `src/utils/object-storage.ts`. Never return an object key or a public/presigned URL: clinical files are served by the API after an access check.

## Hard rules (violating these = request changes on the PR)
1. **Never mutate a `Prescription` or `LabOrder` after issuance.** Corrections = new row with `supersedes_*_id`.
2. **Availability booking must use a DB-level conditional update/transaction.** No app-level "check then write" for slot booking — that's the #1 predicted break (double-booking).
3. **A `Referral` snapshots intake + notes at creation time.** Never let it read live from the original `Consultation` — later edits must not rewrite what a specialist already saw.
4. **Cross-module access only through a module's service interface.** Never import another module's `repositories/*` directly.
5. **Facilities write to their own `FulfillmentRecord` only** — never directly to `Prescription.status` / `LabOrder.status`.
6. Every module = `routes/ controllers/ services/ repositories/`. Keep that shape.
7. **Mutable-record edits use optimistic concurrency (Phase 8, issue #49).** Individual-resource read returns a strong version `ETag` (`"4"`); PATCH/PUT must send it in `If-Match` — missing is `428`, weak/list/garbage is `400`, stale is `412`. Write it as ONE conditional `UPDATE ... WHERE id = ? AND version = ?` that increments `version` (Prisma: `updateManyAndReturn`); read-compare-write is forbidden. Status transitions that are *already* conditional (booking, payment status, verification) keep their own guard, don't get a second `If-Match` one, but still bump + republish the version. Append-only `Prescription`/`LabOrder` are excluded. See ARCHITECTURE.md §5.4.
8. **A signed `Consultation` note is immutable.** Once `signedAt` is set, the
   note and the sign-off cannot change (repository conditional UPDATE + DB
   trigger); corrections are new append-only `ConsultationAddendum` rows.
   Consultation messages and addenda are append-only in the same way.

## Data model map (see ARCHITECTURE.md §4 for full field lists)
`User` (including `locale`, default `en`, Phase 9 #133) → `PatientProfile | DoctorProfile | FacilityProfile`; `User` → `AdminInvite` (Phase 8, issue #39 — hashed/expiring/single-use; `User.deactivatedAt` soft-deactivates an account, refusing login/refresh/access tokens without deleting anything)
`User` (guardian) —< `Guardianship` >— `PatientProfile` (dependent, `userId` null) (Phase 8, issue #42 — docs/adr/0011; create-only, access ends at `AGE_OF_MAJORITY_YEARS`; authorise any act-for-a-patient path through `patientsService.resolveActingProfile`).
`DoctorProfile` —< `DoctorSpecialty` >— `Specialty`
`AvailabilitySlot` (doctor's calendar) → `Appointment` (`availability_slot_id` nullable — a cancelled appointment releases its slot; booking safety is `claimOpenSlot`, not that column) → `IntakeForm`, `Consultation`
`PatientProfile` → `WaitlistEntry` (optional doctor/specialty/facility capability/slot targets; time-boxed offer status)
`Consultation` (`appointmentId` **UNIQUE** — closing a consultation is a create-once operation, `409` on a second attempt; one writer, `consultationsService.createConsultation`, reached from `POST /consultations`, `POST /appointments/:id/consultation` and the orders flow; see docs/adr/0009) → (outcome=referred) → `Referral` (snapshot! required `target_doctor_id` — routed at creation when only a specialty is named, ADR 0008; self-FK lineage `parent_referral_id`, no-show/loop/admin flags) → new `Appointment`
`Appointment` → `Consultation` → immutable `Prescription`(+`PrescriptionItem`) / `LabOrder`(+`LabResult`)
`LabResult` (issue #16) — one per `LabOrder`, attached once by the order's own facility; the file is in object storage under `resultObjectKey`, readable only by the patient, ordering doctor and fulfilling facility. Carries the facility's `abnormality` (`normal|abnormal|critical`, issue #72); abnormal/critical results open exactly one `LabResultAcknowledgement` (owner: the ordering doctor, `escalationDueAt` fixed at attach time; one-shot acknowledge, conditional escalate).
`FulfillmentRecord` (facility-owned) references exactly one order through real FKs (`prescription_id` XOR `lab_order_id`, enforced by a DB CHECK — docs/adr/0012) but doesn't mutate it; one row per order.
`User` → `EmailVerificationToken` (Phase 8, issue #34 — hashed/expiring, single-use; `User.emailVerifiedAt` gates booking, consultation/referral mutations and payment mutations, never login/browsing).
`User` → `AccessLog` (Phase 8, issue #45 — PHI read-access log: who viewed which clinical record, when; fire-and-forget writes, fail-open).
`User` → `Notification` (Phase 6, issue #93 — typed, owner-scoped in-app inbox; payloads contain identifiers, not clinical detail).
`OutboxEvent` (issue #94 — transactionally published, at-least-once delivery, idempotent handlers).
`LoginAttempt` (Phase 8, issue #35 — Postgres-backed login throttle buckets, one per normalised email and per client IP; counters move only via a conditional upsert).
`PatientProfile` → `PatientExport` → `PatientExportChunk` (Phase 8, issue #40 — right-of-access export jobs + their chunked JSON bundle; each module contributes a section via its own service, registered in `src/export-sections.ts` — see ARCHITECTURE.md §3.1).
Account deletion (Phase 8, issue #41 — docs/adr/0010): anonymise in place (`User.deletedAt`, `PatientProfile.anonymizedAt`), never cascade. `PatientProfile.userId` is ON DELETE RESTRICT; new patient-linked clinical tables must be RESTRICT too **and** register a retention hold in `src/retention-holds.ts`.
`FacilityProfile` → `WalletLink` (payout address; a re-link becomes the payee only at `effectiveAt`, after `WALLET_LINK_COOLDOWN_HOURS` — issue #328) ; `PatientProfile` → `PatientWalletLink` (payer address, ADR 0005) ; `Prescription` or `LabOrder` → exactly one typed `PaymentIntent` FK (issue #85), whose `amount` is in the smallest unit of a per-environment allowlisted `assetCode` (issue #79)

Mutable records above (plus `Appointment` and `PaymentIntent`) carry a `version` int for the `ETag`/`If-Match` convention — hard rule 7, ARCHITECTURE.md §5.4. Mutable profile fields a new route exposes need a conditional write, not just a `.update()`.

`Symptom` → `SymptomSpecialty` (issue #60 — curated, admin-managed symptom →
specialty guidance with a 1–5 weight; public autocomplete via `/symptoms`,
doctor search via `GET /doctors?symptom=<slug>` ranked by weight. A search
aid, not a diagnosis and not ML; no PHI in either table — see ARCHITECTURE.md §4.15)

`Consultation` (Phase 2, issues #61/#64) → `ConsultationMessage` (append-only,
encrypted body) → `ConsultationMessageAttachment` (object storage; access-checked
short-lived signed URLs), and → `ConsultationAddendum` (append-only, only after
`Consultation.signedAt` is set). `Consultation` → `FollowUpRequest` (issue #63;
one per consultation, immutable encrypted note snapshot, `open|booked|expired`,
`bookedAppointmentId`) → `Appointment` with origin `follow_up`.

## Payments (Phase 5.5 — see docs/adr/0004-custodial-payments-v1.md)
- **Custodial v1**: `docforum-core` holds its own Stellar payer + releaser identities (`PLATFORM_PAYER_SECRET`/`PLATFORM_RELEASER_SECRET` env vars today). Patients never hold or sign with a wallet — the only reason this is possible without violating `docforum-web`'s "no direct Stellar calls" hard rule. **Releaser custody is decided (issue #25, `docs/adr/0016-releaser-key-custody.md`):** a 2-of-4 Stellar multisig releaser for production escrows, per-escrow releaser recorded on the intent; until the SDK can collect the second signature, no production escrow is funded under the multisig.
- `WalletLink` is scoped to the **facility** (the on-chain payee), not the patient.
- Each issued order stores its selected facility and clinician-entered total in XLM stroops; a database check requires exactly one PaymentIntent order FK.
- Release/refund are now **automatic** (issues #83/#84): the order transition publishes `order.fulfilled` / `order.rejected` / `order.expired` in its own transaction and the transactional-outbox worker settles the escrow with retries/backoff. `POST /payments/intents/:id/{release,refund}` remains an audited admin override. Only a whole-order `fulfilled` (all items across all facilities dispensed) releases — partial fulfilment never does; a rejection refunds only when nothing was dispensed and no record is still open; `NotFunded` is a terminal `failed` reconcile, not a retry loop.
- The actual Stellar contract calls go through `@docforum/escrow-sdk` (`backend/src/modules/payments/services/escrow-sdk-loader.ts` — dynamic `import()`, the SDK is ESM-only and this backend is CommonJS). Never reimplement contract-calling logic in this repo. The SDK used today (0.2.0) has no prepare call, so prepare returns `503 ESCROW_SDK_PREPARE_UNSUPPORTED` until the 0.3.0 prepare/submit call (docforum-escrow #58) lands.

## Known unresolved design gaps (do not silently "fix" without flagging in PR description)
- ~~No routing rule for a referral with no specific target doctor~~ **Resolved (issue #6, `docs/adr/0008-referral-routing-without-target-doctor.md`):** a specialty-only referral is routed **at creation** to the least-loaded eligible doctor (verified, holds the specialty, not the referring doctor, account not deactivated; fewest `pending`+`accepted` referrals, ties broken by doctor id). `target_doctor_id` stays NOT NULL — zero eligible doctors fails the creation with `422 REFERRAL_NO_ELIGIBLE_TARGET` and writes no row. PRD §8.2.2's "waiting for a specialist" state is still not built (deferred on purpose: it needs a nullable target, which this ADR rejects).
- No time-based expiry/TTL job for held slots or pending referrals — the referral *no-show* cascade (#67) now reaches `expired`, but nothing expires a referral (or a held slot) purely by age. Issue #8 / #19.
- `AuditEvent` exists (§4.10 of ARCHITECTURE.md) and records booking (both booking paths), doctor verification, payment fund/release/refund, the patient's referral accept/decline and the referral admin actions — auth (the admin login-throttle clear), the referral's creation + cascade transitions, and the remaining Phase 4 order transitions are still unaudited. PRD §7 is not satisfied yet.
- `IntakeForm` stores patient-owned structured symptoms and optional notes (issue #1); appointment linkage and booking-before-intake enforcement remain issue #2. `Referral.snapshotIntake` **is now implemented** (issue #5, `20261126155359_referral_snapshot_intake`): AES-256-GCM encrypted JSON copy of `{ symptoms, freeTextNotes }` written once at creation, null when no intake form exists at that time.
- ~~Polymorphic `FulfillmentRecord.order_id` is a sketch, not final — may need splitting into two tables~~ **Resolved (Phase 5 prerequisite, issue #13, `docs/adr/0012-fulfillment-record-typed-order-fks.md`):** one table, no polymorphism — `order_type`/`order_id` are replaced by real `prescription_id`/`lab_order_id` FKs (each unique, a CHECK requires exactly one) plus the `facility_id` FK, all `RESTRICT`. Splitting into two tables was considered and rejected. Consequences #14/#15 must honor: the row is created once per order by the facility-selection path, and `fulfilled` is reachable **only** through the facility's own conditional update (hard rule 5, ARCHITECTURE.md §5.3 step 5).
- `AuditEvent` foundation exists (Phase 8, issue #43 — ARCHITECTURE.md §4.10): append-only (DB triggers), written by `auditService.record(tx, …)` **inside the same transaction** as the change. Wired for booking (direct and referral-origin), doctor verification, payment fund/release/refund, referral accept/decline and referral admin actions (`entity_type: 'Referral'`), and every wallet link (`entity_type: 'WalletLink'`, issue #328) — **Phase 4 transitions must call it when they're built.** There is one audit table: referral actions go into it, not into a second one. Never put PHI in `metadata`.
- No email/SMS provider integrated yet (Phase 6, issue #17) — email verification (issue #34) therefore can't deliver its link on a hosted deployment; `backend/scripts/mark-email-verified.mjs` is the interim operator path.
- One doctor = one calendar assumed; multi-facility doctors not modeled.
- Non-custodial payments are only half-built: prepare exists (issue #80), submit/fee-bump does not, and the SEP-10 patient-wallet link flow that creates `PatientWalletLink` rows is not implemented. `PaymentIntent.refundAfter` uses the intent's `createdAt` as the order-expiry anchor because orders have no expiry field yet (Phase 4).
- `@docforum/escrow-sdk` 0.2.0 has no prepare call, so `/payments/intents/:id/prepare` returns `503 ESCROW_SDK_PREPARE_UNSUPPORTED` against the real SDK until docforum-escrow publishes SDK 0.3.0 (docforum-core #32 / docforum-escrow #58). Integration tests exercise the endpoint with a mocked SDK.

## Overengineering guardrails (things NOT to build yet)
- No custom video/WebRTC.
- No ML-based doctor-matching/recommendation.
- No configurable RBAC matrix — 4 fixed roles only.
- No chat delivery receipts/typing indicators — plain message log.
- No custom scheduling recurrence engine — fixed-length slot generation only.
- No microservice split, no separate CI/repos per module.

## Where things live
- Backend modules: `backend/src/modules/<name>/{routes,controllers,services,repositories}`
- Data model source of truth: `backend/prisma/schema/` (one `.prisma` file per module; see its README)
- Frontend: lives in [`docforum-web`](https://github.com/DocForum/docforum-web) (React + TypeScript + Vite); this repo is backend-only — see ROADMAP.md's org note and the superseded Phase 7.
- Roadmap / status: `ROADMAP.md` — **must be updated on every contribution that changes scope or completes work**.


## Escrow event monitoring (issue #86)
- EscrowEventCursor stores one pagination cursor per contract deployment; configure each historical deployment as ESCROW_CONTRACTS=CONTRACT_ID@START_LEDGER,...
- EscrowChainEvent stores deduplicated Soroban events. The admin endpoint is GET /admin/payments/escrow-events.
- Unmatched release/refund events are high-severity alerts; RPC retention loss is surfaced as catchupError and must be reconciled explicitly.
- Operator actions for both cases are in [docs/runbooks/escrow-event-alerts.md](docs/runbooks/escrow-event-alerts.md) (issue #356): reading the endpoint, triaging an unmatched release or refund, pausing wallet funding, and recovering from a retention gap. The runbook also lists the controls that do not exist yet (no acknowledgement workflow, no dead-letter requeue, no switch for already-escrowed settlements).
