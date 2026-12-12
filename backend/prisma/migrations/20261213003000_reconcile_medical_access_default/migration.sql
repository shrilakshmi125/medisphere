ALTER TABLE "MedicalRecordAccess"
  ALTER COLUMN "status" SET DEFAULT 'PENDING';

CREATE INDEX IF NOT EXISTS "Conversation_donorContactRequestId_idx"
  ON "Conversation"("donorContactRequestId");
