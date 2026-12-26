-- Issue #495: doctors can pause accepting new bookings.
ALTER TABLE "DoctorProfile" ADD COLUMN "acceptingNewBookings" BOOLEAN NOT NULL DEFAULT true;

-- Issue #496: languages a doctor consults in (BCP 47 primary subtags).
ALTER TABLE "DoctorProfile" ADD COLUMN "languages" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE INDEX "DoctorProfile_languages_gin_idx"
  ON "DoctorProfile" USING GIN ("languages");

-- Issue #494: when an appointment became completed. Null on every existing
-- row — no backfill guesswork.
ALTER TABLE "Appointment" ADD COLUMN "completedAt" TIMESTAMP(3);
