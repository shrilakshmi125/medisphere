-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "PrescriptionStatus" AS ENUM ('DRAFT', 'ISSUED', 'ARCHIVED');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- AlterTable Prescription
ALTER TABLE "Prescription" ADD COLUMN IF NOT EXISTS "status" "PrescriptionStatus" NOT NULL DEFAULT 'ISSUED';
ALTER TABLE "Prescription" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "Prescription_patientId_status_isLatest_idx" ON "Prescription"("patientId", "status", "isLatest");

-- AlterTable MedicationSchedule
ALTER TABLE "MedicationSchedule" ADD COLUMN IF NOT EXISTS "numberOfTablets" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "MedicationSchedule" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);
