import {
  activeWalletKeyId,
  decrypt,
  encryptWallet,
  isCurrentWalletRecord,
  validateNWCString,
} from "../app/lib/encryption.server";
import { prisma } from "../app/lib/prisma.server";

const batchSize = 100;

async function migrateWallets(apply: boolean) {
  const keyId = activeWalletKeyId();
  let after: string | undefined;
  const counts = {
    current: 0,
    pending: 0,
    migrated: 0,
    changed: 0,
    unreadable: 0,
  };
  // A pass starts from the beginning. Current records are authenticated in
  // verification mode, and compare-and-swap prevents restoring a changed grant.
  for (;;) {
    const records: { id: string; encryptedNwc: string | null }[] =
      await prisma.user.findMany({
        where: {
          encryptedNwc: { not: null },
          ...(after && { id: { gt: after } }),
        },
        orderBy: { id: "asc" },
        take: batchSize,
        select: { id: true, encryptedNwc: true },
      });
    if (!records.length) break;
    for (const { id, encryptedNwc } of records) {
      after = id;
      if (encryptedNwc === null) continue;
      const current = isCurrentWalletRecord(encryptedNwc, keyId);
      if (current && apply) {
        counts.current++;
        continue;
      }

      let connection: string;
      try {
        connection = decrypt(encryptedNwc, id);
        if (!validateNWCString(connection))
          throw new Error("Invalid wallet connection");
      } catch {
        counts.unreadable++;
        continue;
      }
      if (current) {
        counts.current++;
      } else if (apply) {
        const result = await prisma.user.updateMany({
          where: { id, encryptedNwc },
          data: { encryptedNwc: encryptWallet(connection, id) },
        });
        if (result.count === 1) counts.migrated++;
        else counts.changed++;
      } else {
        counts.pending++;
      }
    }
  }
  console.info(JSON.stringify(counts));
  if (counts.unreadable || counts.changed || counts.pending)
    process.exitCode = 1;
}

const mode = process.argv[2];
if ((mode !== "--apply" && mode !== "--verify") || process.argv.length !== 3) {
  console.error("Specify --verify or --apply");
  process.exitCode = 1;
} else {
  try {
    await migrateWallets(mode === "--apply");
  } catch {
    // Database exceptions may contain a statement, supplied values or connection metadata.
    console.error(
      "Wallet migration stopped. Check database and key configuration, then rerun."
    );
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect().catch(() => {
      process.exitCode = 1;
    });
  }
}
