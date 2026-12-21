-- DropForeignKey
ALTER TABLE "IntakeForm" DROP CONSTRAINT "IntakeForm_patientProfileId_fkey";

-- AddForeignKey
ALTER TABLE "IntakeForm" ADD CONSTRAINT "IntakeForm_patientProfileId_fkey" FOREIGN KEY ("patientProfileId") REFERENCES "PatientProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
