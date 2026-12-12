CREATE TABLE "AnalyticsWeeklyArchive" (
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "pubkey" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "replyStatus" TEXT NOT NULL,
    "supportStatus" TEXT NOT NULL,
    "replies" INTEGER,
    "receipts" INTEGER,
    "sats" BIGINT,
    "sourceRevision" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    PRIMARY KEY ("userId", "pubkey", "startAt", "endAt"),
    CHECK ("pubkey" ~ '^[0-9a-f]{64}$' AND "sourceRevision" ~ '^[0-9a-f]{64}$'),
    CHECK ("endAt" > "startAt"),
    CHECK ("replyStatus" IN ('covered','observed','pending','limited')),
    CHECK ("supportStatus" IN ('covered','observed','pending','limited')),
    CHECK (("replyStatus" IN ('covered','observed')) = ("replies" IS NOT NULL)),
    CHECK (("supportStatus" IN ('covered','observed')) = ("receipts" IS NOT NULL)),
    CHECK (("receipts" IS NULL) = ("sats" IS NULL)),
    CHECK ("replies" BETWEEN 0 AND 1000 AND ("replyStatus" <> 'observed' OR "replies" > 0)),
    CHECK ("receipts" BETWEEN 0 AND 1000 AND ("supportStatus" <> 'observed' OR "receipts" > 0)),
    CHECK ("sats" BETWEEN 0 AND 9007199254740991),
    CHECK ("replies" IS NOT NULL OR "receipts" IS NOT NULL)
);
CREATE INDEX "AnalyticsWeeklyArchive_endAt_idx" ON "AnalyticsWeeklyArchive" ("endAt");

-- Keep aggregate totals from existing detailed paid reviews. Collaborator
-- identifiers, excerpts, and receipt records stay only in the detailed table.
WITH candidates AS (
    SELECT r."userId", r."startAt", r."endAt", r."revision", r."checkedAt", r.id,
           r.evidence->>'pubkey' AS pubkey,
           r.evidence#>>'{conversations,status}' AS reply_status,
           r.evidence#>>'{support,status}' AS support_status,
           CASE WHEN jsonb_typeof(r.evidence#>'{conversations,count}') = 'number'
                      AND (r.evidence#>>'{conversations,count}') ~ '^[0-9]{1,4}$'
                  THEN (r.evidence#>>'{conversations,count}')::integer END AS replies,
           CASE WHEN jsonb_typeof(r.evidence#>'{support,count}') = 'number'
                      AND (r.evidence#>>'{support,count}') ~ '^[0-9]{1,4}$'
                  THEN (r.evidence#>>'{support,count}')::integer END AS receipts,
           CASE WHEN jsonb_typeof(r.evidence#>'{conversations,items}') = 'array'
                  THEN jsonb_array_length(r.evidence#>'{conversations,items}') END AS reply_rows,
           CASE WHEN jsonb_typeof(r.evidence#>'{support,items}') = 'array'
                  THEN r.evidence#>'{support,items}' END AS zap_rows
    FROM "AnalyticsWeeklyReview" AS r
    WHERE r."isDetailed" AND r."endAt" >= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - INTERVAL '90 days'
      AND r."endAt" - r."startAt" BETWEEN INTERVAL '6 days' AND INTERVAL '8 days'
      AND r.evidence->>'pubkey' ~ '^[0-9a-f]{64}$'
      AND r."revision" ~ '^[0-9a-f]{64}$'
      AND r.evidence->>'revision' = r."revision"
      AND r.evidence->>'start' = extract(epoch FROM r."startAt")::bigint::text
      AND r.evidence->>'end' = extract(epoch FROM r."endAt")::bigint::text
), valid_scopes AS (
    SELECT *
    FROM candidates
    WHERE (replies IS NOT NULL OR receipts IS NOT NULL)
      AND CASE reply_status
            WHEN 'covered' THEN replies BETWEEN 0 AND 1000 AND reply_rows = replies
            WHEN 'observed' THEN replies BETWEEN 1 AND 1000 AND reply_rows = replies
            WHEN 'pending' THEN replies IS NULL
            WHEN 'limited' THEN replies IS NULL
            ELSE false END
      AND CASE support_status
            WHEN 'covered' THEN receipts BETWEEN 0 AND 1000 AND jsonb_array_length(zap_rows) = receipts
            WHEN 'observed' THEN receipts BETWEEN 1 AND 1000 AND jsonb_array_length(zap_rows) = receipts
            WHEN 'pending' THEN receipts IS NULL
            WHEN 'limited' THEN receipts IS NULL
            ELSE false END
), valid_totals AS (
    SELECT v.*, CASE WHEN receipts IS NOT NULL THEN z.sats END AS sats
    FROM valid_scopes AS v
    CROSS JOIN LATERAL (
        SELECT COALESCE(sum(amount), 0)::bigint AS sats, count(amount) AS valid
        FROM (
            SELECT CASE WHEN jsonb_typeof(item->'sats') = 'number'
                              AND item->>'sats' ~ '^[1-9][0-9]{0,12}$'
                         THEN (item->>'sats')::bigint END AS amount
            FROM jsonb_array_elements(CASE WHEN v.receipts IS NOT NULL THEN v.zap_rows ELSE '[]'::jsonb END) AS item
        ) AS amounts
    ) AS z
    WHERE v.receipts IS NULL OR (z.valid = v.receipts AND z.sats <= 9007199254740991)
)
INSERT INTO "AnalyticsWeeklyArchive" (
    "userId", "pubkey", "startAt", "endAt", "replyStatus", "supportStatus",
    "replies", "receipts", "sats", "sourceRevision", "checkedAt"
)
SELECT DISTINCT ON ("userId", pubkey, "startAt", "endAt")
    "userId", pubkey, "startAt", "endAt", reply_status, support_status,
    replies, receipts, sats, revision, "checkedAt"
FROM valid_totals
ORDER BY "userId", pubkey, "startAt", "endAt",
    ((reply_status = 'covered')::integer + (support_status = 'covered')::integer) DESC,
    ((replies IS NOT NULL)::integer + (receipts IS NOT NULL)::integer) DESC,
    "checkedAt" DESC, id DESC;
