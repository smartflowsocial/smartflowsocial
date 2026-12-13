CREATE TABLE "AnalyticsPerformanceWeek" (
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "pubkey" TEXT NOT NULL,
  "startAt" TIMESTAMP(3) NOT NULL,
  "endAt" TIMESTAMP(3) NOT NULL,
  "detailed" BOOLEAN NOT NULL,
  "timezone" TEXT NOT NULL,
  "checkedAt" TIMESTAMP(3) NOT NULL,
  "projection" JSONB NOT NULL,
  CONSTRAINT "AnalyticsPerformanceWeek_pkey" PRIMARY KEY ("userId", "pubkey", "startAt", "endAt", "detailed")
);

CREATE INDEX "AnalyticsPerformanceWeek_detailed_endAt_idx" ON "AnalyticsPerformanceWeek"("detailed", "endAt");
