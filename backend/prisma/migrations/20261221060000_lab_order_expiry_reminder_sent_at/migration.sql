-- Issue #543: track when a lab-order expiry reminder was sent, so the sweep
-- that finds orders due for a reminder doesn't repeat one it already sent.
ALTER TABLE "LabOrder" ADD COLUMN "expiryReminderSentAt" TIMESTAMP(3);
