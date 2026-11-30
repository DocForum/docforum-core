---
file: docs/api/README.md
section: Appointments (`/appointments`) — `backend/src/modules/appointments`
---
| `POST /appointments/:id/reschedule` | patient (own appointment, verified email) | `{ newSlotId }` | Atomically claims the new open slot and releases the old one. `409 APPOINTMENT_NOT_RESCHEDULABLE` or `SLOT_NOT_AVAILABLE` when the appointment or target slot cannot be moved. Idempotent requests require the normal idempotency key. |
| `POST /appointments/:id/cancel` | patient (own appointment, verified email) | — | Cancels a scheduled appointment, releases its slot, and applies the referral cascade. `409` when it is no longer scheduled. |
| `POST /appointments/waitlist/join` | patient (verified email) | `{ doctorProfileId?, specialtyId?, earliestAcceptable, latestAcceptable, holdDurationMinutes? }` | Adds one active waitlist entry for the requested doctor or specialty and time window. Duplicate active entries return `409 WAITLIST_DUPLICATE`. |
| `POST /appointments/waitlist/leave` | patient (verified email) | `{ entryId }` | Deactivates the caller's waitlist entry. `404 WAITLIST_NOT_YOURS` and `409 WAITLIST_ALREADY_ACCEPTED` protect other users and accepted offers. |
| `GET /appointments/waitlist/list` | patient | — | Lists the caller's active and historical waitlist entries, including any current offer and expiry. |
| `POST /appointments/waitlist/accept` | patient (verified email) | `{ entryId }` | Converts a live offer into an appointment through the conditional slot claim. `409 WAITLIST_NOT_ACTIVE` or `WAITLIST_OFFER_EXPIRED` leaves the entry unchanged. |
