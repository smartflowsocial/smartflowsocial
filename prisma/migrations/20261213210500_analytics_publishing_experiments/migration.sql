CREATE TABLE "AnalyticsPublishingExperiment" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "pubkey" TEXT NOT NULL,
  "queueId" TEXT NOT NULL,
  "queueName" TEXT NOT NULL,
  "timezone" TEXT NOT NULL,
  "mode" TEXT NOT NULL,
  "format" TEXT NOT NULL,
  "metric" TEXT NOT NULL,
  "slot" INTEGER NOT NULL,
  "target" INTEGER NOT NULL,
  "baselineStart" TIMESTAMP(3) NOT NULL,
  "baselineEnd" TIMESTAMP(3) NOT NULL,
  "baseline" JSONB NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  "reviewAt" TIMESTAMP(3) NOT NULL,
  "cancelledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "AnalyticsPublishingExperiment_userId_pubkey_reviewAt_idx"
  ON "AnalyticsPublishingExperiment"("userId", "pubkey", "reviewAt");
