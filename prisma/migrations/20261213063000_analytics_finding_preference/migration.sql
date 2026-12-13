CREATE TABLE "AnalyticsFindingPreference" (
    "userId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rule" INTEGER NOT NULL,
    "focus" TEXT NOT NULL,
    "preferred" TEXT NOT NULL,
    "shownFirst" TEXT NOT NULL,
    CONSTRAINT "AnalyticsFindingPreference_pkey" PRIMARY KEY ("userId", "startAt"),
    CONSTRAINT "AnalyticsFindingPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AnalyticsFindingPreference_preferred_check" CHECK ("preferred" IN ('goal', 'recency')),
    CONSTRAINT "AnalyticsFindingPreference_shownFirst_check" CHECK ("shownFirst" IN ('goal', 'recency'))
);

CREATE INDEX "AnalyticsFindingPreference_recordedAt_idx" ON "AnalyticsFindingPreference"("recordedAt");

CREATE TABLE "AnalyticsMobileVitalBucket" (
    "day" DATE NOT NULL,
    "metric" TEXT NOT NULL,
    "lowerMs" INTEGER NOT NULL,
    "samples" INTEGER NOT NULL,
    CONSTRAINT "AnalyticsMobileVitalBucket_pkey" PRIMARY KEY ("day", "metric", "lowerMs"),
    CONSTRAINT "AnalyticsMobileVitalBucket_metric_check" CHECK ("metric" IN ('LCP', 'INP')),
    CONSTRAINT "AnalyticsMobileVitalBucket_values_check" CHECK ("lowerMs" >= 0 AND "samples" > 0)
);
