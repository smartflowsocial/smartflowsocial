ALTER TABLE "User" ADD COLUMN "analyticsHistoryClearedAt" TIMESTAMP(3);
ALTER TABLE "AnalyticsWeeklyArchive"
    ADD COLUMN "timezone" TEXT,
    ADD COLUMN "provenance" JSONB,
    ADD COLUMN "correctedAt" TIMESTAMP(3);

CREATE TABLE "AnalyticsContentCheckpoint" (
    "userId" TEXT NOT NULL,
    "pubkey" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "hours" INTEGER NOT NULL,
    "format" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL,
    "correctedAt" TIMESTAMP(3),
    "covered" BOOLEAN NOT NULL,
    "counts" JSONB NOT NULL,
    CONSTRAINT "AnalyticsContentCheckpoint_pkey" PRIMARY KEY ("userId", "pubkey", "eventId", "hours"),
    CONSTRAINT "AnalyticsContentCheckpoint_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "AnalyticsContentCheckpoint_userId_pubkey_publishedAt_idx"
    ON "AnalyticsContentCheckpoint"("userId", "pubkey", "publishedAt");

CREATE TABLE "AnalyticsPublishingWeek" (
    "userId" TEXT NOT NULL,
    "pubkey" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "timezone" TEXT NOT NULL,
    "scheduled" INTEGER NOT NULL,
    "published" INTEGER NOT NULL,
    "failed" INTEGER NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AnalyticsPublishingWeek_pkey" PRIMARY KEY ("userId", "pubkey", "startAt", "endAt"),
    CONSTRAINT "AnalyticsPublishingWeek_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "AnalyticsHistoryCorrection" (
    "id" BIGSERIAL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "pubkey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3),
    "eventId" TEXT,
    "hours" INTEGER,
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "previous" JSONB NOT NULL,
    "revised" JSONB NOT NULL,
    CONSTRAINT "AnalyticsHistoryCorrection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "AnalyticsHistoryCorrection_userId_id_idx" ON "AnalyticsHistoryCorrection"("userId", "id");

CREATE FUNCTION save_analytics_week_correction() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO "AnalyticsHistoryCorrection" (
        "userId", "pubkey", "kind", "startAt", "endAt", "recordedAt", "previous", "revised"
    ) VALUES (
        NEW."userId", NEW.pubkey, 'weekly', NEW."startAt", NEW."endAt", NEW."correctedAt",
        jsonb_build_object('replies', OLD.replies, 'receipts', OLD.receipts, 'sats', OLD.sats::text,
            'replyStatus', OLD."replyStatus", 'supportStatus', OLD."supportStatus", 'sourceRevision', OLD."sourceRevision"),
        jsonb_build_object('replies', NEW.replies, 'receipts', NEW.receipts, 'sats', NEW.sats::text,
            'replyStatus', NEW."replyStatus", 'supportStatus', NEW."supportStatus", 'sourceRevision', NEW."sourceRevision")
    );
    RETURN NEW;
END;
$$;

CREATE TRIGGER analytics_week_correction AFTER UPDATE ON "AnalyticsWeeklyArchive"
FOR EACH ROW WHEN (NEW."correctedAt" IS NOT NULL AND OLD."correctedAt" IS DISTINCT FROM NEW."correctedAt")
EXECUTE FUNCTION save_analytics_week_correction();

CREATE FUNCTION save_analytics_content_correction() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO "AnalyticsHistoryCorrection" (
        "userId", "pubkey", "kind", "startAt", "eventId", "hours", "recordedAt", "previous", "revised"
    ) VALUES (
        NEW."userId", NEW.pubkey, 'checkpoint', NEW."publishedAt", NEW."eventId", NEW.hours, NEW."capturedAt",
        OLD.counts || jsonb_build_object('covered', OLD.covered, 'capturedAt', OLD."capturedAt"),
        NEW.counts || jsonb_build_object('covered', NEW.covered, 'capturedAt', NEW."capturedAt")
    );
    RETURN NEW;
END;
$$;

CREATE TRIGGER analytics_content_correction AFTER UPDATE ON "AnalyticsContentCheckpoint"
FOR EACH ROW WHEN (OLD.counts IS DISTINCT FROM NEW.counts)
EXECUTE FUNCTION save_analytics_content_correction();
