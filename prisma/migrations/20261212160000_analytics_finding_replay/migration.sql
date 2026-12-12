ALTER TABLE "AnalyticsWeeklyReview"
    ADD COLUMN "findingDecision" JSONB,
    ADD COLUMN "findingDecidedAt" TIMESTAMP(3),
    ADD CONSTRAINT "AnalyticsWeeklyReview_finding_pair"
        CHECK (("findingDecision" IS NULL) = ("findingDecidedAt" IS NULL));
