import { prisma } from "~/lib/prisma.server";

import { lockAnalyticsHistory } from "./history-lock.server";

export async function clearAnalyticsHistory(userId: string) {
  return prisma.$transaction(
    async (tx) => {
      if (!(await lockAnalyticsHistory(tx, userId))) return false;
      const where = { userId };
      const clearedAt = new Date();
      await tx.user.update({
        where: { id: userId },
        data: {
          analyticsHistoryClearedAt: clearedAt,
          analyticsReviewKey: null,
          analyticsNextCheckAt: clearedAt,
          analyticsHistoryNextCheckAt: null,
          analyticsEngagementNextCheckAt: null,
        },
      });
      await tx.analyticsWeeklyReview.deleteMany({ where });
      await tx.analyticsWeeklyArchive.deleteMany({ where });
      await tx.analyticsWeeklyParticipation.deleteMany({ where });
      await tx.analyticsWeeklyDismissal.deleteMany({ where });
      await tx.analyticsFindingPreference.deleteMany({ where });
      await tx.analyticsFollowerObservation.deleteMany({ where });
      await tx.analyticsAudienceObservation.deleteMany({ where });
      await tx.analyticsFollowerActivityArchive.deleteMany({ where });
      await tx.analyticsContentCheckpoint.deleteMany({ where });
      await tx.analyticsEngagementDay.deleteMany({ where });
      await tx.analyticsPerformanceWeek.deleteMany({ where });
      await tx.analyticsWorkActivityDay.deleteMany({ where });
      await tx.analyticsQueuePublication.deleteMany({ where });
      await tx.analyticsPublishingWeek.deleteMany({ where });
      await tx.analyticsPublishingExperiment.deleteMany({ where });
      await tx.analyticsOpportunityPreference.deleteMany({ where });
      await tx.analyticsOpportunityObservation.deleteMany({ where });
      await tx.analyticsHistoryCorrection.deleteMany({ where });
      await tx.postPerformanceObservation.deleteMany({ where });
      await tx.postPerformanceLatest.deleteMany({ where });
      await tx.postAnalyticsDaily.deleteMany({ where });
      await tx.trackedAuthorEvent.updateMany({
        where,
        data: {
          lastSnapshotAttemptAt: null,
          firstIndexedAt: null,
          firstCanonicalSnapshotAt: null,
        },
      });
      return true;
    },
    { timeout: 15_000 }
  );
}
