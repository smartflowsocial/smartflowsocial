CREATE TABLE "AnalyticsQueuePublication" (
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "eventId" TEXT NOT NULL,
  "kind" INTEGER NOT NULL,
  "queueId" TEXT,
  "queueName" TEXT,
  "publishedAt" TIMESTAMP(3) NOT NULL,
  "recycled" BOOLEAN NOT NULL,
  CONSTRAINT "AnalyticsQueuePublication_pkey" PRIMARY KEY ("userId", "eventId")
);

CREATE INDEX "AnalyticsQueuePublication_userId_publishedAt_eventId_idx"
  ON "AnalyticsQueuePublication" ("userId", "publishedAt", "eventId");

CREATE FUNCTION record_analytics_queue_publication() RETURNS TRIGGER AS $$
DECLARE
  publication_at TIMESTAMP(3);
  history_floor TIMESTAMP(3);
  was_recycled BOOLEAN := FALSE;
  event_kind INTEGER;
BEGIN
  IF NEW."currentState" <> 'PUBLISHED' OR NEW."nostrEventId" IS NULL
    OR NEW."nostrEventId" !~ '^[0-9a-f]{64}$' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD."currentState" = 'PUBLISHED' AND OLD."nostrEventId" = NEW."nostrEventId" THEN
      IF TG_TABLE_NAME = 'Post' THEN
        IF OLD."publishedAt" IS NOT NULL THEN
          RETURN NULL;
        END IF;
      ELSIF OLD."postedAt" IS NOT NULL THEN
        RETURN NULL;
      END IF;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'Post' THEN
    IF NEW."postKind" <> 'POST' OR NEW.repost OR NEW."isQuotedPost" THEN
      RETURN NULL;
    END IF;
    publication_at := NEW."publishedAt";
    event_kind := 1;
    SELECT EXISTS (SELECT 1 FROM "PostReuse" WHERE "copyId" = NEW.id) INTO was_recycled;
  ELSE
    publication_at := NEW."postedAt";
    event_kind := 30023;
  END IF;
  IF publication_at IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT "analyticsHistoryClearedAt" INTO history_floor FROM "User"
    WHERE id = NEW."userId" AND "deletionStartedAt" IS NULL FOR UPDATE;
  IF NOT FOUND OR (history_floor IS NOT NULL AND publication_at < history_floor) THEN
    RETURN NULL;
  END IF;
  INSERT INTO "AnalyticsQueuePublication" ("userId", "eventId", kind, "queueId", "queueName", "publishedAt", recycled)
    SELECT NEW."userId", NEW."nostrEventId", event_kind, q.id, q.name, publication_at, was_recycled
    FROM (SELECT NEW."queueTypeId" AS queue_id) source
    LEFT JOIN "QueueType" q ON q.id = source.queue_id AND q."userId" = NEW."userId"
    ON CONFLICT ("userId", "eventId") DO NOTHING;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Post_captureAnalyticsQueuePublication"
  AFTER INSERT OR UPDATE OF "currentState", "nostrEventId", "publishedAt" ON "Post"
  FOR EACH ROW EXECUTE FUNCTION record_analytics_queue_publication();

CREATE TRIGGER "LongFormPost_captureAnalyticsQueuePublication"
  AFTER INSERT OR UPDATE OF "currentState", "nostrEventId", "postedAt" ON "LongFormPost"
  FOR EACH ROW EXECUTE FUNCTION record_analytics_queue_publication();
