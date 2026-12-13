CREATE TABLE "AnalyticsOpportunityPreference" (
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "pubkey" TEXT NOT NULL,
  "sourcePostId" TEXT NOT NULL,
  "hiddenUntil" TIMESTAMP(3),
  "changedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AnalyticsOpportunityPreference_pkey" PRIMARY KEY ("userId", "pubkey", "sourcePostId")
);
