-- Phase 4, issues #517/#518/#519:
--   #518 moves the lab test catalog behind `GET /lab-tests` (issue #70) from
--   a hard-coded array into a real table, seeded with the same ten rows so
--   the response is unchanged; #517 adds `retiredAt` to `Medication` so the
--   catalog can be admin-managed without ever rewriting an issued
--   prescription's snapshot.
--
-- Hand-written: `npx` could not be spawned from this Windows shell for
-- `scripts/gen-migration.mjs` (same limitation noted in the
-- 20261128120000_closure_calendar migration). Drift-checked against
-- prisma/schema/ with `node scripts/check-migration-drift.mjs`.

-- CreateTable
CREATE TABLE "LabTest" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "specimenType" TEXT,
    "category" TEXT,
    "retiredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LabTest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LabTest_code_key" ON "LabTest"("code");

-- AlterTable
ALTER TABLE "Medication" ADD COLUMN "retiredAt" TIMESTAMP(3);

-- Seed: the ten rows previously hard-coded in
-- backend/src/modules/lab-tests/services/index.ts (issue #70), unchanged.
INSERT INTO "LabTest" ("id", "code", "name", "specimenType", "category", "updatedAt") VALUES
    (gen_random_uuid(), 'CBC', 'Complete blood count', 'blood', 'haematology', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'FBC', 'Full blood count', 'blood', 'haematology', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'BMP', 'Basic metabolic panel', 'blood', 'chemistry', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'CMP', 'Comprehensive metabolic panel', 'blood', 'chemistry', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'LIPID', 'Lipid panel', 'blood', 'chemistry', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'HBA1C', 'Glycated haemoglobin', 'blood', 'chemistry', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'UA', 'Urinalysis', 'urine', 'urinalysis', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'PT', 'Prothrombin time', 'blood', 'coagulation', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'INR', 'International normalised ratio', 'blood', 'coagulation', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'COVID19-PCR', 'SARS-CoV-2 PCR', 'nasopharyngeal swab', 'microbiology', CURRENT_TIMESTAMP);
