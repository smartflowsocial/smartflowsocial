-- Preserve session history while revoking credentials issued before verified Nostr sign-in.
UPDATE "Session"
SET "revokedAt" = CURRENT_TIMESTAMP
WHERE "revokedAt" IS NULL AND "expiresAt" > CURRENT_TIMESTAMP;
