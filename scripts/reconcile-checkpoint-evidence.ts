import type { PrismaClient } from "@prisma/client";

import { reconcileCheckpointCustody } from "../app/features/analytics/data/checkpoint-custody.server";
import { prisma } from "../app/lib/prisma.server";

async function main() {
  if (process.argv.length > 3)
    throw new Error("Usage: reconcile-checkpoint-evidence [after-receipt]");
  const result = await reconcileCheckpointCustody(
    prisma as unknown as PrismaClient,
    process.argv[2] ?? "0",
  );
  console.log(JSON.stringify(result));
}

main().then(
  () => process.exit(0),
  () => {
    console.error("The bounded checkpoint custody page did not settle");
    process.exit(1);
  },
);
