BEGIN;
SET LOCAL lock_timeout = '2s';

-- Every previously accepted row satisfies the expanded checks. Enforce them
-- for new writes without scanning existing outbox rows under the DDL lock.
ALTER TABLE "public"."OutboxEvent"
  DROP CONSTRAINT "OutboxEvent_aggregateType_check",
  ADD CONSTRAINT "OutboxEvent_aggregateType_check"
    CHECK ("aggregateType" IN ('Post', 'LongFormPost', 'Giveaway')) NOT VALID,
  DROP CONSTRAINT "OutboxEvent_eventType_check",
  ADD CONSTRAINT "OutboxEvent_eventType_check"
    CHECK ("eventType" IN (
      'POST_SCHEDULED',
      'LONGFORM_SCHEDULED',
      'POST_CANCELLED',
      'LONGFORM_CANCELLED',
      'POST_DELETE_REQUESTED',
      'LONGFORM_DELETE_REQUESTED',
      'POST_CREATED',
      'POST_UPDATED',
      'POST_PUBLISHED',
      'POST_DELETED',
      'LONGFORM_CREATED',
      'LONGFORM_UPDATED',
      'LONGFORM_PUBLISHED',
      'LONGFORM_DELETED',
      'GIVEAWAY_RELATIONSHIP_VERIFY'
    )) NOT VALID;

COMMIT;
