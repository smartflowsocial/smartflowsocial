CREATE TABLE "AnalyticsWeeklyParticipation" (
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "pubkey" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "lookback" INTEGER NOT NULL,
    "active" INTEGER NOT NULL,
    "returning" INTEGER,
    "firstObserved" INTEGER,
    "daily" INTEGER[] NOT NULL,
    "revisions" TEXT[] NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    PRIMARY KEY ("userId", "pubkey", "startAt", "endAt", "lookback"),
    CHECK ("pubkey" ~ '^[0-9a-f]{64}$' AND "endAt" > "startAt"),
    CHECK ("lookback" IN (1, 2, 4) AND cardinality("revisions") = "lookback" + 1),
    CHECK ("active" BETWEEN 0 AND 2000 AND cardinality("daily") = 7),
    CHECK (0 <= ALL ("daily") AND "active" >= ALL ("daily")),
    CHECK (("returning" IS NULL) = ("firstObserved" IS NULL)),
    CHECK ("returning" IS NULL OR (
        ("returning" = 0 OR "returning" >= 5)
        AND ("firstObserved" = 0 OR "firstObserved" >= 5)
        AND "returning" + "firstObserved" = "active"
    ))
);
CREATE INDEX "AnalyticsWeeklyParticipation_endAt_idx"
    ON "AnalyticsWeeklyParticipation" ("endAt");
