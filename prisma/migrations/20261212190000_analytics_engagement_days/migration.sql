ALTER TABLE "User" ADD COLUMN "analyticsEngagementNextCheckAt" TIMESTAMP(3);

CREATE TABLE "AnalyticsEngagementDay" (
    "userId" TEXT NOT NULL,
    "pubkey" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "timezone" TEXT NOT NULL,
    "covered" BOOLEAN NOT NULL,
    "count" BIGINT NOT NULL,
    "targets" INTEGER NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL,
    "correctedAt" TIMESTAMP(3),
    CONSTRAINT "AnalyticsEngagementDay_pkey" PRIMARY KEY ("userId", "pubkey", "metric", "startAt", "endAt"),
    CONSTRAINT "AnalyticsEngagementDay_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
