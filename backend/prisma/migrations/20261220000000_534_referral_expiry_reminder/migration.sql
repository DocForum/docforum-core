-- Issue #534: remind the referring doctor once before a pending referral's
-- TTL deadline, and track that it was sent so the sweep job never repeats it.

ALTER TABLE "Referral" ADD COLUMN "expiryReminderSentAt" TIMESTAMP(3);
