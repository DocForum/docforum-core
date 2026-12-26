Phase 2: record when an appointment was completed and anchor the
consultation thread on it
([issue #494](https://github.com/DocForum/docforum-core/issues/494)).
`Appointment.completedAt` (nullable) is set in the same conditional `UPDATE`
that moves an appointment to `completed`
(`appointmentsRepo.updateStatusIfScheduled`), so a race can never set it
twice. `consultations/services/access.assertThreadOpen` now anchors the
thread's closing window on it when present, falling back to
`Consultation.createdAt` for rows completed before this column existed. No
backfill: every pre-existing row is left `null`.
