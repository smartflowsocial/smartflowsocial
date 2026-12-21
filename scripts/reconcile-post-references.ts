import type { PrismaClient } from "@prisma/client";

import { reconcilePostReferences } from "../app/features/posts/repositories/post-reference-custody.server";
import { prisma } from "../app/lib/prisma.server";

async function main() {
  if (process.argv.length > 3)
    throw new Error("Usage: reconcile-post-references [after-receipt]");
  const result = await reconcilePostReferences(
    prisma as unknown as PrismaClient,
    process.argv[2] ?? "0"
  );
  console.log(JSON.stringify(result));
}

main().then(
  () => process.exit(0),
  () => {
    console.error(
      "The bounded scheduled-reference custody page did not settle"
    );
    process.exit(1);
  }
);
