-- Apply only after all older web and worker processes have stopped.
ALTER TABLE "User" DROP COLUMN "primarySignerProfile";
