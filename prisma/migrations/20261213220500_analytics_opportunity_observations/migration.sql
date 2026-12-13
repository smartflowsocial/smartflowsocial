CREATE TABLE "AnalyticsOpportunityObservation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "pubkey" TEXT NOT NULL,
    "localWeek" TEXT NOT NULL,
    "sourcePostId" TEXT NOT NULL,
    "sourceEventId" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "eligibleAt" TIMESTAMP(3) NOT NULL,
    "viewedAt" TIMESTAMP(3),
    "openedAt" TIMESTAMP(3),
    CONSTRAINT "AnalyticsOpportunityObservation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AnalyticsOpportunityObservation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "AnalyticsOpportunityObservation_scope_key" ON "AnalyticsOpportunityObservation"("userId", "pubkey", "localWeek", "sourcePostId");
CREATE INDEX "AnalyticsOpportunityObservation_period_idx" ON "AnalyticsOpportunityObservation"("userId", "pubkey", "eligibleAt");

ALTER TABLE "AnalyticsFollowUp" ADD COLUMN "opportunityId" TEXT;
ALTER TABLE "AnalyticsFollowUp" ADD CONSTRAINT "AnalyticsFollowUp_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "AnalyticsOpportunityObservation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "AnalyticsFollowUp_opportunityId_idx" ON "AnalyticsFollowUp"("opportunityId");
