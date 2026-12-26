Phase 9: reconciled `PRD.md` §8.1.3, §8.1.4 and §8.2.9 with shipped work
([issue #489](https://github.com/DocForum/docforum-core/issues/489)), each with
a dated note checked against the code. §8.1.3: referral expiry
(`jobs/referral-expiry.ts`) and lab-order expiry (`jobs/lab-order-expiry.ts`)
are live and held slots are not applicable, but prescriptions still never
expire, and `jobs/order-expiry.ts` auto-confirms receipt of fulfilled orders
rather than expiring anything. §8.1.4: `IntakeForm` exists and referrals
snapshot intake into `Referral.snapshotIntake`, but booking still does not
require intake. Issue #2 is closed while `validateIntake` is unused, so the
snapshot can be null. §8.2.9: doctors have an IANA `timeZone` that slot
generation, closures and doctor views use, and facilities have an optional
one; patients have none, and storage and the ICS feed stay UTC. No code,
schema or endpoint changes.
