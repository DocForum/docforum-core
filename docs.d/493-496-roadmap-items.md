---
file: ROADMAP.md
section: Phase 2 — Intake, appointments, consultations
---
- [x] Doctors can pause accepting new bookings. Tracked as [issue #495](https://github.com/DocForum/docforum-core/issues/495) — `DoctorProfile.acceptingNewBookings`, hidden from `GET /doctors`, refused with `409` on direct booking, excluded from specialty-only referral routing; existing appointments, explicit referrals, follow-ups and waitlist offers unaffected.
- [x] Record the languages a doctor consults in and filter search by them. Tracked as [issue #496](https://github.com/DocForum/docforum-core/issues/496) — `DoctorProfile.languages` (ISO 639-1 subtags), `GET /doctors?language=`.
- [x] Record when an appointment was completed and anchor the consultation thread on it. Tracked as [issue #494](https://github.com/DocForum/docforum-core/issues/494) — `Appointment.completedAt`, set atomically with the status transition; the consultation thread's closing window anchors on it, falling back to `Consultation.createdAt` for older rows.
- [x] Generate the same slot window for several days in one request. Tracked as [issue #493](https://github.com/DocForum/docforum-core/issues/493) — `POST /availability/doctors/:doctorProfileId/slots/generate-batch`, up to 31 dates, per-date results, one transaction for the slots created.
