ALTER TABLE "User" ADD COLUMN "analyticsFocus" TEXT;

CREATE TABLE "AnalyticsWeeklyReview" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
    "timezone" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "revision" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AnalyticsWeeklyReview_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AnalyticsWeeklyReview_userId_startAt_endAt_revision_key"
    ON "AnalyticsWeeklyReview"("userId", "startAt", "endAt", "revision");
CREATE INDEX "AnalyticsWeeklyReview_userId_startAt_endAt_checkedAt_idx"
    ON "AnalyticsWeeklyReview"("userId", "startAt", "endAt", "checkedAt");
CREATE INDEX "AnalyticsWeeklyReview_endAt_idx" ON "AnalyticsWeeklyReview"("endAt");

CREATE TABLE "AnalyticsWeeklyDismissal" (
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
    "startAt" TIMESTAMP(3) NOT NULL,
    "candidate" TEXT NOT NULL,
    CONSTRAINT "AnalyticsWeeklyDismissal_pkey" PRIMARY KEY ("userId", "startAt", "candidate")
);
CREATE INDEX "AnalyticsWeeklyDismissal_startAt_idx" ON "AnalyticsWeeklyDismissal"("startAt");
