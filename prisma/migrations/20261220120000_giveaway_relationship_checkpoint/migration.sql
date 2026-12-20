BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE "Giveaway" ADD COLUMN "relationshipCheckpoint" JSONB;
COMMIT;
