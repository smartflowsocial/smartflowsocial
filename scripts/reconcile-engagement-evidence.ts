import type { PrismaClient } from "@prisma/client";

import { reconcileEngagementCustody } from "../app/features/engagement/repositories/engagement-custody.server";
import { prisma } from "../app/lib/prisma.server";

async function main() {
  if (process.argv.length > 3)
    throw new Error("Usage: reconcile-engagement-evidence [after-receipt]");
  const result = await reconcileEngagementCustody(
    prisma as unknown as PrismaClient,
    process.argv[2] ?? "0",
  );
  console.log(JSON.stringify(result));
}

main().then(
  () => process.exit(0),
  () => {
    console.error("The bounded engagement custody page did not settle");
    process.exit(1);
  },
);
