CREATE TABLE "AnalyticsAudienceObservation" (
    "userId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "observed" JSONB NOT NULL,
    "qualified" JSONB NOT NULL,

    CONSTRAINT "AnalyticsAudienceObservation_pkey" PRIMARY KEY ("userId", "version", "day")
);

ALTER TABLE "AnalyticsAudienceObservation"
    ADD CONSTRAINT "AnalyticsAudienceObservation_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "AnalyticsAudienceObservation_version_day_userId_idx"
    ON "AnalyticsAudienceObservation"("version", "day", "userId");
