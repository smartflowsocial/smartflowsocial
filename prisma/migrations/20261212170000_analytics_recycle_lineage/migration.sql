CREATE TABLE "PostReuse" (
  "copyId" TEXT PRIMARY KEY REFERENCES "Post" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "sourceId" TEXT NOT NULL REFERENCES "Post" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "originalId" TEXT NOT NULL REFERENCES "Post" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "PostReuse_sourceId_idx" ON "PostReuse" ("sourceId");
CREATE INDEX "PostReuse_originalId_idx" ON "PostReuse" ("originalId");
