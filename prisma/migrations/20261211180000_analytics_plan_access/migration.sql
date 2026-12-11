ALTER TABLE "User"
  ADD COLUMN "analyticsReviewKey" TEXT,
  ADD COLUMN "analyticsRequestedAt" TIMESTAMP(3),
  ADD COLUMN "analyticsNextCheckAt" TIMESTAMP(3);

CREATE INDEX "User_analyticsNextCheckAt_idx" ON "User"("analyticsNextCheckAt");

ALTER TABLE "AnalyticsWeeklyReview" ADD COLUMN "isDetailed" BOOLEAN NOT NULL DEFAULT true;
