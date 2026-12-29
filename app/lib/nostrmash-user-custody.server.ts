import type { Pool } from "pg";

import { createCustodyPool } from "./nostrmash-reservation.server";

const exactID = /^[a-f0-9]{64}$/;
let receiptPool: Pool | undefined;

export function configuredUserReferenceCustody() {
  const {
    NOSTRMASH_USER_CUSTODY_DATABASE_URL: connectionString,
    NOSTRMASH_USER_CUSTODY_GENERATION: generation,
    NOSTRMASH_USER_CUSTODY_DIGEST: digest,
  } = process.env;
  if (!connectionString && !generation && !digest) return null;
  if (
    !connectionString ||
    !generation ||
    !/^[1-9][0-9]{0,15}$/.test(generation) ||
    !digest ||
    !exactID.test(digest)
  ) {
    throw new Error(
      "NostrMash custody requires a restricted user-reference login and exact lifecycle generation"
    );
  }
  receiptPool ??= createCustodyPool(connectionString, "user");
  return { pool: receiptPool, generation, digest };
}
