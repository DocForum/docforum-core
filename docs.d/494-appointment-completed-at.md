---
file: ARCHITECTURE.md
after: "origin (enum: direct_booking|referral), referral_id (nullable FK -> Referral)"
---
  completed_at (nullable timestamp — issue #494; set once, atomically with
    the conditional UPDATE that moves this appointment to `completed`
    (appointments/repositories.updateStatusIfScheduled). Null on every row
    completed before this column existed — no backfill. The consultation
    thread's closing window (consultations/services/access.assertThreadOpen)
    anchors on this when present, falling back to Consultation.created_at
    for older rows.)
