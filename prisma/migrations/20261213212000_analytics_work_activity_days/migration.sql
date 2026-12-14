CREATE TABLE "AnalyticsWorkActivityDay" (
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "pubkey" TEXT NOT NULL,
  "startAt" TIMESTAMP(3) NOT NULL,
  "endAt" TIMESTAMP(3) NOT NULL,
  "timezone" TEXT NOT NULL,
  "coverage" TEXT NOT NULL,
  "targets" INTEGER NOT NULL,
  "relays" TEXT[] NOT NULL,
  "digest" TEXT NOT NULL,
  "capturedAt" TIMESTAMP(3) NOT NULL,
  "correctedAt" TIMESTAMP(3),
  CONSTRAINT "AnalyticsWorkActivityDay_pkey" PRIMARY KEY ("userId", "pubkey", "startAt", "endAt")
);

CREATE TABLE "AnalyticsWorkActivity" (
  "userId" TEXT NOT NULL,
  "pubkey" TEXT NOT NULL,
  "startAt" TIMESTAMP(3) NOT NULL,
  "endAt" TIMESTAMP(3) NOT NULL,
  "eventId" TEXT NOT NULL,
  "kind" INTEGER NOT NULL,
  "publishedAt" TIMESTAMP(3) NOT NULL,
  "replies" BIGINT NOT NULL,
  "reactions" BIGINT NOT NULL,
  "reposts" BIGINT NOT NULL,
  CONSTRAINT "AnalyticsWorkActivity_pkey" PRIMARY KEY ("userId", "pubkey", "startAt", "endAt", "eventId"),
  CONSTRAINT "AnalyticsWorkActivity_userId_pubkey_startAt_endAt_fkey" FOREIGN KEY ("userId", "pubkey", "startAt", "endAt")
    REFERENCES "AnalyticsWorkActivityDay" ("userId", "pubkey", "startAt", "endAt") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "AnalyticsWorkActivity_userId_pubkey_eventId_startAt_idx"
  ON "AnalyticsWorkActivity" ("userId", "pubkey", "eventId", "startAt");
