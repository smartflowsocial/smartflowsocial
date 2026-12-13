CREATE TABLE "AnalyticsFollowerActivityArchive" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "pubkey" TEXT NOT NULL,
  "timezone" TEXT NOT NULL,
  "windowEnd" TIMESTAMP(3) NOT NULL,
  "observedAt" TIMESTAMP(3) NOT NULL,
  "projection" JSONB NOT NULL
);

CREATE UNIQUE INDEX "AnalyticsFollowerActivityArchive_scope_key"
  ON "AnalyticsFollowerActivityArchive" ("userId", "pubkey", "timezone", "windowEnd");
CREATE INDEX "AnalyticsFollowerActivityArchive_userId_pubkey_id_idx"
  ON "AnalyticsFollowerActivityArchive" ("userId", "pubkey", "id");
