CREATE TABLE "AnalyticsFollowerObservation" (
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
    "day" DATE NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL,
    CONSTRAINT "AnalyticsFollowerObservation_pkey" PRIMARY KEY ("userId", "day")
);
CREATE INDEX "AnalyticsFollowerObservation_day_idx" ON "AnalyticsFollowerObservation"("day");

CREATE TABLE "AnalyticsFollowUp" (
    "draftId" TEXT PRIMARY KEY REFERENCES "Post"("id") ON DELETE CASCADE,
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
    "sourceEventId" TEXT NOT NULL,
    "goalHours" INTEGER NOT NULL,
    "goalMetric" TEXT NOT NULL
);
CREATE INDEX "AnalyticsFollowUp_userId_sourceEventId_idx" ON "AnalyticsFollowUp"("userId", "sourceEventId");
