Phase 6: notify the patient when a referral is created (closes #442).
`createReferral` and `createReferralBatch` publish a `referral.created` domain
event inside the referral creation transaction, with IDs only (`referralId`,
`patientUserId`). The idempotent outbox handler creates one `referral_created`
notification per patient. For a dependent profile with no login,
`patientUserId` is null and nobody is notified — the guardian sees the referral
when acting for the dependent. No schema or endpoint changes.
