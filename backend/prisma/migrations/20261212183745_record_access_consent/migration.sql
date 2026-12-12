CREATE TYPE "MedicalRecordAccessStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'REVOKED');

ALTER TABLE "MedicalRecordAccess"
  ADD COLUMN "status" "MedicalRecordAccessStatus" NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN "reason" TEXT,
  ADD COLUMN "expiresAt" TIMESTAMP(3),
  ADD COLUMN "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "MedicalRecordAccess"
  ALTER COLUMN "canView" SET DEFAULT false,
  ALTER COLUMN "grantedAt" DROP NOT NULL,
  ALTER COLUMN "grantedAt" DROP DEFAULT;

UPDATE "MedicalRecordAccess"
SET "grantedAt" = COALESCE("grantedAt", "requestedAt")
WHERE "canView" = true;
