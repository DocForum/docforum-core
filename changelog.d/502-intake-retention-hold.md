Phase 8: retain patient intake records across account purge
([issue #502](https://github.com/DocForum/docforum-core/issues/502)).
Added `hasIntakeFormsForPatient` to `intake/services`, registered the `intake`
retention hold in `backend/src/retention-holds.ts`, switched
`IntakeForm.patientProfile` from `onDelete: Cascade` to `onDelete: Restrict`
in a constraint-swap migration, updated ADR 0010 to record `IntakeForm` as a
retained clinical record, and added a purge integration test in
`backend/tests/integration/account-deletion.test.mts`.
