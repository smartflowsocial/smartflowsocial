ALTER TABLE "User" ADD COLUMN "analyticsHistoryClearedAt" TIMESTAMP(3);
ALTER TABLE "AnalyticsWeeklyArchive"
    ADD COLUMN "timezone" TEXT,
    ADD COLUMN "provenance" JSONB,
    ADD COLUMN "correctedAt" TIMESTAMP(3);

CREATE TABLE "AnalyticsContentCheckpoint" (
    "userId" TEXT NOT NULL,
    "pubkey" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "hours" INTEGER NOT NULL,
    "format" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL,
    "correctedAt" TIMESTAMP(3),
    "covered" BOOLEAN NOT NULL,
    "counts" JSONB NOT NULL,
    CONSTRAINT "AnalyticsContentCheckpoint_pkey" PRIMARY KEY ("userId", "pubkey", "eventId", "hours"),
    CONSTRAINT "AnalyticsContentCheckpoint_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "AnalyticsContentCheckpoint_userId_pubkey_publishedAt_idx"
    ON "AnalyticsContentCheckpoint"("userId", "pubkey", "publishedAt");

CREATE TABLE "AnalyticsPublishingWeek" (
    "userId" TEXT NOT NULL,
    "pubkey" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "timezone" TEXT NOT NULL,
    "scheduled" INTEGER NOT NULL,
    "published" INTEGER NOT NULL,
    "failed" INTEGER NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AnalyticsPublishingWeek_pkey" PRIMARY KEY ("userId", "pubkey", "startAt", "endAt"),
    CONSTRAINT "AnalyticsPublishingWeek_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "AnalyticsHistoryCorrection" (
    "id" BIGSERIAL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "pubkey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3),
    "eventId" TEXT,
    "hours" INTEGER,
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "previous" JSONB NOT NULL,
    "revised" JSONB NOT NULL,
    CONSTRAINT "AnalyticsHistoryCorrection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "AnalyticsHistoryCorrection_userId_id_idx" ON "AnalyticsHistoryCorrection"("userId", "id");
