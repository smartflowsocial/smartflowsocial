ALTER TABLE "PostPerformanceObservation"
    ADD COLUMN "sourceMeasuredAt" TIMESTAMP(3),
    ADD COLUMN "projection" TEXT;

ALTER TABLE "PostPerformanceLatest"
    ADD COLUMN "sourceMeasuredAt" TIMESTAMP(3),
    ADD COLUMN "projection" TEXT;
