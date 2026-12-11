CREATE TYPE "PostPerformanceCountSource" AS ENUM ('NOSTRMASH', 'NOSTR_CACHE');

ALTER TABLE "TrackedAuthorEvent" ADD COLUMN "lastSnapshotAttemptAt" TIMESTAMP(3);
ALTER TABLE "PostPerformanceObservation" ADD COLUMN "countSource" "PostPerformanceCountSource";
ALTER TABLE "PostPerformanceLatest" ADD COLUMN "countSource" "PostPerformanceCountSource";
