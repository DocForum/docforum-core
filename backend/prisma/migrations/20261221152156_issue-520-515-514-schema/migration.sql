-- AlterTable
ALTER TABLE "FacilityProfile" ADD COLUMN     "openingHours" JSONB,
ADD COLUMN     "timeZone" TEXT;

-- AlterTable
ALTER TABLE "FulfillmentRecord" ADD COLUMN     "confirmedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "PatientExport" ADD COLUMN     "bundleContentType" TEXT,
ADD COLUMN     "bundleObjectKey" TEXT;

