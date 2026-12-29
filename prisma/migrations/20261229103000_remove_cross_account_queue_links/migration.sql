UPDATE "Post" AS post
SET "queueTypeId" = NULL
FROM "QueueType" AS queue
WHERE post."queueTypeId" = queue.id AND post."userId" <> queue."userId";

UPDATE "LongFormPost" AS post
SET "queueTypeId" = NULL
FROM "QueueType" AS queue
WHERE post."queueTypeId" = queue.id AND post."userId" <> queue."userId";
