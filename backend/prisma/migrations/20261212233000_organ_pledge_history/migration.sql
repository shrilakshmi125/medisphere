-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "OrganPledgeStatus" AS ENUM ('ACTIVE', 'WITHDRAWN');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "OrganPledge" (
    "id" TEXT NOT NULL,
    "donorId" TEXT NOT NULL,
    "status" "OrganPledgeStatus" NOT NULL DEFAULT 'ACTIVE',
    "categories" TEXT[],
    "consentVisibility" BOOLEAN NOT NULL DEFAULT false,
    "consentContact" BOOLEAN NOT NULL DEFAULT false,
    "preferredContact" "ContactMethod" NOT NULL DEFAULT 'IN_APP',
    "allowPhoneSharing" BOOLEAN NOT NULL DEFAULT false,
    "withdrawnAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrganPledge_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "OrganPledgeEvent" (
    "id" TEXT NOT NULL,
    "pledgeId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrganPledgeEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "OrganPledge_donorId_key" ON "OrganPledge"("donorId");
CREATE INDEX IF NOT EXISTS "OrganPledge_status_consentVisibility_idx" ON "OrganPledge"("status", "consentVisibility");
CREATE INDEX IF NOT EXISTS "OrganPledgeEvent_pledgeId_createdAt_idx" ON "OrganPledgeEvent"("pledgeId", "createdAt");

DO $$ BEGIN
  ALTER TABLE "OrganPledge" ADD CONSTRAINT "OrganPledge_donorId_fkey"
    FOREIGN KEY ("donorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "OrganPledgeEvent" ADD CONSTRAINT "OrganPledgeEvent_pledgeId_fkey"
    FOREIGN KEY ("pledgeId") REFERENCES "OrganPledge"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

INSERT INTO "OrganPledge" (
  "id",
  "donorId",
  "status",
  "categories",
  "consentVisibility",
  "consentContact",
  "preferredContact",
  "allowPhoneSharing",
  "createdAt",
  "updatedAt"
)
SELECT
  md5(random()::text || clock_timestamp()::text),
  dp."userId",
  'ACTIVE',
  dp."organPreferences",
  dp."consentOrganVisibility",
  dp."consentOrganContact",
  dp."preferredContact",
  dp."allowPhoneSharing",
  dp."createdAt",
  dp."updatedAt"
FROM "DonorProfile" dp
WHERE dp."consentOrganInterest" = true
  AND cardinality(dp."organPreferences") > 0
ON CONFLICT ("donorId") DO NOTHING;
