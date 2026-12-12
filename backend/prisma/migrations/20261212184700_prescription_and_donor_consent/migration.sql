CREATE TYPE "PrescriptionAccessStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'REVOKED');
CREATE TYPE "DonorContactRequestStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN', 'COMPLETED');

ALTER TABLE "DonorProfile"
  ADD COLUMN "consentOrganVisibility" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "consentOrganContact" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "PrescriptionAccess" (
  "id" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "requesterId" TEXT NOT NULL,
  "grantedById" TEXT NOT NULL,
  "prescriptionId" TEXT,
  "status" "PrescriptionAccessStatus" NOT NULL DEFAULT 'PENDING',
  "reason" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3),
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "grantedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PrescriptionAccess_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DonorContactRequest" (
  "id" TEXT NOT NULL,
  "donorId" TEXT NOT NULL,
  "requesterId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "status" "DonorContactRequestStatus" NOT NULL DEFAULT 'PENDING',
  "message" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "respondedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DonorContactRequest_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Conversation" ADD COLUMN "donorContactRequestId" TEXT;
CREATE UNIQUE INDEX "Conversation_donorContactRequestId_key" ON "Conversation"("donorContactRequestId");
CREATE INDEX "PrescriptionAccess_patientId_status_idx" ON "PrescriptionAccess"("patientId", "status");
CREATE INDEX "PrescriptionAccess_requesterId_status_idx" ON "PrescriptionAccess"("requesterId", "status");
CREATE INDEX "PrescriptionAccess_prescriptionId_idx" ON "PrescriptionAccess"("prescriptionId");
CREATE INDEX "DonorContactRequest_donorId_status_idx" ON "DonorContactRequest"("donorId", "status");
CREATE INDEX "DonorContactRequest_requesterId_status_idx" ON "DonorContactRequest"("requesterId", "status");
CREATE INDEX "Conversation_donorContactRequestId_idx" ON "Conversation"("donorContactRequestId");

ALTER TABLE "PrescriptionAccess" ADD CONSTRAINT "PrescriptionAccess_patientId_fkey"
  FOREIGN KEY ("patientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PrescriptionAccess" ADD CONSTRAINT "PrescriptionAccess_requesterId_fkey"
  FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PrescriptionAccess" ADD CONSTRAINT "PrescriptionAccess_grantedById_fkey"
  FOREIGN KEY ("grantedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PrescriptionAccess" ADD CONSTRAINT "PrescriptionAccess_prescriptionId_fkey"
  FOREIGN KEY ("prescriptionId") REFERENCES "Prescription"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DonorContactRequest" ADD CONSTRAINT "DonorContactRequest_donorId_fkey"
  FOREIGN KEY ("donorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DonorContactRequest" ADD CONSTRAINT "DonorContactRequest_requesterId_fkey"
  FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_donorContactRequestId_fkey"
  FOREIGN KEY ("donorContactRequestId") REFERENCES "DonorContactRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;
