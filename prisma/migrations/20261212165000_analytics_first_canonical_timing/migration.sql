ALTER TABLE "TrackedAuthorEvent"
  ADD COLUMN "firstIndexedAt" TIMESTAMP(3),
  ADD COLUMN "firstCanonicalSnapshotAt" TIMESTAMP(3);
