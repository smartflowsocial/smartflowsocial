import { describe, expect, it } from "vitest";

import { removeHostedMediaFromLibrary } from "~/features/upload/services/media.server";
import { prisma } from "~/lib/prisma.server";
import { explicitTestDatabaseUrl } from "~/lib/test-database-target";

describe.runIf(
  !!explicitTestDatabaseUrl(process.env) &&
    process.env["SKIP_DATABASE_TESTS"] !== "true"
)("hosted media library ownership", () => {
  it("removes only the caller's hosted reference to a shared object", async () => {
    const [owner, other] = await prisma.$transaction([
      prisma.user.create({
        data: { npub: `media-owner-${crypto.randomUUID()}` },
      }),
      prisma.user.create({
        data: { npub: `media-other-${crypto.randomUUID()}` },
      }),
    ]);
    const url = "https://media.example.test/shared.jpg";
    try {
      const [first, second, external] = await prisma.$transaction([
        prisma.media.create({
          data: { userId: owner.id, provider: "BLOSSOM_SFS", url },
        }),
        prisma.media.create({
          data: { userId: other.id, provider: "BLOSSOM_SFS", url },
        }),
        prisma.media.create({
          data: {
            userId: owner.id,
            provider: "S3",
            url: "https://media.example.test/own.jpg",
          },
        }),
      ]);

      await expect(
        removeHostedMediaFromLibrary(first.id, other.id)
      ).resolves.toBe(false);
      await expect(
        removeHostedMediaFromLibrary(external.id, owner.id)
      ).resolves.toBe(false);
      await expect(
        removeHostedMediaFromLibrary(first.id, owner.id)
      ).resolves.toBe(true);
      await expect(
        removeHostedMediaFromLibrary(first.id, owner.id)
      ).resolves.toBe(false);
      expect(
        await prisma.media.findUnique({ where: { id: second.id } })
      ).toMatchObject({
        userId: other.id,
        url,
      });
      expect(
        await prisma.media.findUnique({ where: { id: external.id } })
      ).not.toBeNull();
    } finally {
      await prisma.user.deleteMany({
        where: { id: { in: [owner.id, other.id] } },
      });
    }
  });
});
