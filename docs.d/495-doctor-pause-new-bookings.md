---
file: ARCHITECTURE.md
after: "time_zone (IANA identifier used when interpreting the doctor's availability)"
---
  accepting_new_bookings (boolean, default true — issue #495; false hides the
    doctor from GET /doctors, refuses direct booking of their open slots with
    409 DOCTOR_NOT_ACCEPTING_NEW_BOOKINGS checked before the slot claim inside
    the booking transaction, and excludes them from specialty-only referral
    routing (doctors/repositories.findEligibleDoctorsForSpecialty); existing
    appointments, explicit (named-doctor) referrals, follow-up bookings and
    pending waitlist offers are unaffected)
