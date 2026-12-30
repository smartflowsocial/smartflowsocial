import { prisma } from "~/lib/prisma.server";

// Bounded cleanup leaves a short operational window for recently expired
// authentication and upload records. Expiration already blocks their use.
export async function purgeExpiredAccessData(now = new Date()) {
  const cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const where = { expiresAt: { lt: cutoff } };
  const select = { id: true } as const;
  const orderBy = { expiresAt: "asc" } as const;
  const batch = { where, select, orderBy, take: 1000 };
  const [challenges, sessions, intents] = await Promise.all([
    prisma.loginChallenge.findMany(batch),
    prisma.session.findMany(batch),
    prisma.mediaUploadIntent.findMany(batch),
  ]);
  const ids = (rows: Array<{ id: string }>) => ({
    ...where,
    id: { in: rows.map((row) => row.id) },
  });
  const result = await prisma.$transaction([
    prisma.loginChallenge.deleteMany({ where: ids(challenges) }),
    prisma.session.deleteMany({ where: ids(sessions) }),
    prisma.mediaUploadIntent.deleteMany({ where: ids(intents) }),
  ]);
  return {
    challenges: result[0].count,
    sessions: result[1].count,
    uploadIntents: result[2].count,
  };
}
