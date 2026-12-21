-- One-time staging operation for the December relationship checkpoint port.
-- This records the canonical names of four byte-identical applied migrations.
-- Preserve the staging aliases while the previous staging image is a rollback option.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '5s';

LOCK TABLE "_prisma_migrations" IN SHARE ROW EXCLUSIVE MODE;

DO $$
DECLARE
  migration record;
BEGIN
  FOR migration IN
    SELECT *
    FROM (VALUES
      ('20261213210000_giveaway_relationship_checkpoint',
       '20261220120000_giveaway_relationship_checkpoint',
       '32812542d45f0787cc5518450c850293610683ffe7235f38304e607f5dd3a15d'),
      ('20261213210500_giveaway_relationship_outbox',
       '20261220120500_giveaway_relationship_outbox',
       '46aa122892a25e8c62e25b92dc941131e03e4fb25428db862e5918a11bcbce7c'),
      ('20261213211000_broadcast_dispatch_outbox',
       '20261220121000_broadcast_dispatch_outbox',
       'b79382e1699f0867168819581883df8ff234fe1b5078fdda9c73417e101c58f9'),
      ('20261213211500_broadcast_relationship_checkpoint',
       '20261220121500_broadcast_relationship_checkpoint',
       'ad9a7ebf46a1a2063679e98efc4b2544bd94abd126d29b584f6e8de94b479141')
    ) AS aliases(staging, canonical, checksum)
  LOOP
    IF (SELECT count(*) FROM "_prisma_migrations"
        WHERE migration_name = migration.staging) <> 1
      OR NOT EXISTS (
        SELECT 1 FROM "_prisma_migrations" WHERE migration_name = migration.staging
          AND checksum = migration.checksum AND finished_at IS NOT NULL AND rolled_back_at IS NULL
      )
    THEN
      RAISE EXCEPTION 'Missing or unexpected staging migration %', migration.staging;
    END IF;

    IF EXISTS (
      SELECT 1 FROM "_prisma_migrations" WHERE migration_name = migration.canonical
    ) THEN
      IF (SELECT count(*) FROM "_prisma_migrations"
          WHERE migration_name = migration.canonical) <> 1
        OR NOT EXISTS (
          SELECT 1 FROM "_prisma_migrations" WHERE migration_name = migration.canonical
            AND checksum = migration.checksum AND finished_at IS NOT NULL AND rolled_back_at IS NULL
        )
      THEN
        RAISE EXCEPTION 'Unexpected canonical migration %', migration.canonical;
      END IF;
    ELSE
      INSERT INTO "_prisma_migrations"
        (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
      SELECT gen_random_uuid()::text, checksum, finished_at, migration.canonical, started_at,
        applied_steps_count
      FROM "_prisma_migrations" WHERE migration_name = migration.staging;
    END IF;
  END LOOP;
END $$;

COMMIT;
