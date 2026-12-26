# Glossary of DocForum terms

Plain-language definitions for terms used across the PRD, architecture notes,
ADRs and code. Each entry links to the document or source file that defines
it.

## Addendum

A correction or addition to a consultation note after the note is signed.
Addenda are new append-only rows (`ConsultationAddendum`); the signed note
itself is never edited. See [ARCHITECTURE.md §4.3](ARCHITECTURE.md) and
[ADR 0009](docs/adr/0009-consultation-close-once.md).

## Cascade

The same-transaction handoff that keeps a referral in step with its booked
appointment: a completed appointment completes the referral, a cancellation
returns it to `pending`, and the second no-show expires it. See
[ARCHITECTURE.md §5.2](ARCHITECTURE.md) and [PRD.md §8.1.3](PRD.md).

## Confirmed signal

A derived boolean on an order that says the patient has effectively accepted
receipt: either they confirmed receipt, or the order was fulfilled,
undisputed, and the confirmation window has passed. See
[`backend/src/utils/order-utils.ts`](backend/src/utils/order-utils.ts).

## Escrow

A Stellar smart-contract account that holds the patient's payment until the
order is fulfilled, then releases it to the facility (or refunds it).
See [ADR 0002](docs/adr/0002-stellar-escrow-for-fulfillment-payout.md),
[ADR 0004](docs/adr/0004-custodial-payments-v1.md) and
[ADR 0005](docs/adr/0005-non-custodial-patient-payments.md).

## Fee sponsorship

The platform's fee-sponsor account pays Stellar network fees for a patient's
prepared transaction, within per-patient and global budgets
(`FEE_SPONSOR_*` settings). See
[ADR 0005](docs/adr/0005-non-custodial-patient-payments.md) and the
fee-sponsorship section in
[`backend/src/modules/payments/services/index.ts`](backend/src/modules/payments/services/index.ts).

## Follow-up request

A request created when a doctor closes a consultation as needing follow-up;
the patient can book one appointment within its time window. See
[ARCHITECTURE.md §4.3](ARCHITECTURE.md) and
[`backend/prisma/schema/consultations.prisma`](backend/prisma/schema/consultations.prisma).

## Fulfillment record

The facility-side row for an order routed to that facility
(`FulfillmentRecord`). It owns one `FulfillmentItem` per routed item, and its
status is derived from those items rather than set directly. See
[ARCHITECTURE.md §4.7](ARCHITECTURE.md) and
[ADR 0012](docs/adr/0012-fulfillment-record-typed-order-fks.md).

## Guardianship

The explicit relation that lets a patient guardian manage a login-less
dependent patient profile it created. Access ends when the guardian revokes
it or the dependent reaches the age of majority. See
[ADR 0011](docs/adr/0011-guardian-dependent-profiles.md).

## Hop limit

The maximum length of a referral lineage chain (`REFERRAL_MAX_HOPS`, default
4). A referral that would exceed it is rejected with `422`. See
[PRD.md §8.1.2](PRD.md) and
[`backend/src/config/sections/referrals.ts`](backend/src/config/sections/referrals.ts).

## Item-level dispensing

Marking one item of a prescription or lab order as dispensed at a facility.
Each item can be dispensed once, enforced by a unique index, so partial
fulfillment and split routing are possible without double-dispensing. See
[ARCHITECTURE.md §4.7](ARCHITECTURE.md) and the issue #73 amendment in
[ADR 0012](docs/adr/0012-fulfillment-record-typed-order-fks.md).

## Loop flag

A marker set on a referral when its target doctor or specialty already appears
in the referral chain. The referral is still created, and the flag surfaces
it in the admin queue for a human decision. See
[PRD.md §8.1.2](PRD.md) and
[`backend/prisma/schema/referrals.prisma`](backend/prisma/schema/referrals.prisma).

## Majority

The age at which guardian access to a dependent profile ends, computed in UTC
on the person's date of birth (`AGE_OF_MAJORITY_YEARS`, default 18). See
[ADR 0011](docs/adr/0011-guardian-dependent-profiles.md).

## Outbox

The `OutboxEvent` table that records an event in the same transaction as the
domain change, then dispatches it after commit with retries and a dead-letter
state. See [ARCHITECTURE.md §4.13](ARCHITECTURE.md) and
[`backend/src/jobs/outbox-events.ts`](backend/src/jobs/outbox-events.ts).

## Payment intent

The record of one order's payment lifecycle (`PaymentIntent`): its amount in
the asset's smallest unit, escrow references, and status from `created` to
`escrowed`, `released` or `refunded`. See
[ARCHITECTURE.md §4.17](ARCHITECTURE.md) and
[`backend/prisma/schema/payments.prisma`](backend/prisma/schema/payments.prisma).

## Referral snapshot

The immutable copies of the patient's intake and the consultation notes taken
when a referral is created (`snapshotIntake`, `snapshotNotes`). Later edits to
the originals do not change what the specialist already saw. See
[ARCHITECTURE.md §4.4](ARCHITECTURE.md) and
[`backend/prisma/schema/referrals.prisma`](backend/prisma/schema/referrals.prisma).

## Retention hold

A named check (`RETENTION_HOLDS`) that stops account deletion from purging a
patient profile while clinical, order, payment, audit or guardianship records
still point at it. See
[ADR 0010](docs/adr/0010-account-deletion-and-clinical-record-retention.md)
and [`backend/src/retention-holds.ts`](backend/src/retention-holds.ts).

## Sign-off and addendum

Sign-off records that a doctor has finished a consultation note (`signedAt`);
after that the note is locked and corrections go in append-only addenda. See
[ARCHITECTURE.md §4.3](ARCHITECTURE.md) and
[ADR 0009](docs/adr/0009-consultation-close-once.md).

## Stroops

The smallest unit of native XLM: 1 XLM equals 10,000,000 stroops. Order prices
and payment amounts are stored as integer smallest-unit amounts, never
floating point. See [ADR 0004](docs/adr/0004-custodial-payments-v1.md) and
[ARCHITECTURE.md §4.17](ARCHITECTURE.md).

## Wallet link

A saved Stellar address for a patient payer (`PatientWalletLink`, verified
through SEP-10) or a facility payout wallet (`WalletLink`, with a cool-down
before a re-link takes effect). See
[ARCHITECTURE.md §4.17](ARCHITECTURE.md) and
[ADR 0005](docs/adr/0005-non-custodial-patient-payments.md).
