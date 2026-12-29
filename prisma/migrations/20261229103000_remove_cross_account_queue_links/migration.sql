WITH detached AS (
  UPDATE "Post" AS post
  SET "queueTypeId" = NULL
  FROM "QueueType" AS queue
  WHERE post."queueTypeId" = queue.id AND post."userId" <> queue."userId"
  RETURNING post.id, post."userId"
), scheduled AS (
  UPDATE "ScheduledPostRead" AS projection
  SET "queueTypeName" = 'unassigned', "queueTypeColorToken" = NULL
  FROM detached
  WHERE projection."postId" = detached.id AND projection."userId" = detached."userId"
)
UPDATE "PublishedPostRead" AS projection
SET "queueTypeName" = 'unassigned', "queueTypeColorToken" = NULL
FROM detached
WHERE projection."postId" = detached.id AND projection."userId" = detached."userId";

UPDATE "LongFormPost" AS post
SET "queueTypeId" = NULL
FROM "QueueType" AS queue
WHERE post."queueTypeId" = queue.id AND post."userId" <> queue."userId";

UPDATE "Post" AS post
SET "hashTagPresetId" = NULL
FROM "HashTagPreset" AS preset
WHERE post."hashTagPresetId" = preset.id AND post."userId" <> preset."userId";

UPDATE "LongFormPost" AS post
SET "hashTagPresetId" = NULL
FROM "HashTagPreset" AS preset
WHERE post."hashTagPresetId" = preset.id AND post."userId" <> preset."userId";

UPDATE "QueueType" AS queue
SET "hashTagPresetId" = NULL
FROM "HashTagPreset" AS preset
WHERE queue."hashTagPresetId" = preset.id AND queue."userId" <> preset."userId";
