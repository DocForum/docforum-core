Phase 2: doctors can pause accepting new bookings
([issue #495](https://github.com/DocForum/docforum-core/issues/495)).
`DoctorProfile.acceptingNewBookings` (default `true`), editable through
`PATCH /doctors/me`. When `false`: hidden from `GET /doctors`, direct booking
of their open slots refuses with `409 DOCTOR_NOT_ACCEPTING_NEW_BOOKINGS`
(checked before the slot claim, inside the booking transaction — the DB-level
claim guarantee is unchanged), and excluded from specialty-only referral
routing. Existing appointments, explicit (named-doctor) referrals, follow-up
bookings and pending waitlist offers continue unaffected — a paused doctor
still has to action the patients already in their queue. Admins see the flag
in the doctor verification queue they already get.
