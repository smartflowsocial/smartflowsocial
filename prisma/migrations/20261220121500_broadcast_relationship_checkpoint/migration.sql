BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE "BroadcastCampaign" ADD COLUMN "relationshipCheckpoint" JSONB;
COMMIT;
