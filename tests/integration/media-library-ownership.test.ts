import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  nip19,
} from "nostr-tools";
import { RouterContextProvider } from "react-router";
import { describe, expect, it } from "vitest";

import { createUserSession } from "~/features/auth/session.server";
import {
  listMediaForUser,
  removeHostedMediaFromLibrary,
} from "~/features/upload/services/media.server";
import { env } from "~/lib/env.server";
import { prisma } from "~/lib/prisma.server";
import { explicitTestDatabaseUrl } from "~/lib/test-database-target";
import { loader as redirectMedia } from "~/routes/media.$assetId.$variant";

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
  it("only redirects for the owner and validates historically stored destinations", async () => {
    const initialBase = env.BLOSSOM_SFS_PUBLIC_URL;
    env.BLOSSOM_SFS_PUBLIC_URL = "https://media.example.test/library";
    const signer = generateSecretKey();
    const [owner, other] = await prisma.$transaction([
      prisma.user.create({
        data: { npub: nip19.npubEncode(getPublicKey(signer)) },
      }),
      prisma.user.create({
        data: { npub: `media-other-${crypto.randomUUID()}` },
      }),
    ]);
    const sha256 = "b".repeat(64);
    const safeUrl = `https://media.example.test/library/${sha256}.png`;
    const route = new URL("https://app.example.test");
    try {
      await prisma.media.createMany({
        data: [
          { userId: owner.id, provider: "BLOSSOM_SFS", url: safeUrl, sha256 },
          {
            userId: owner.id,
            provider: "BLOSSOM_SFS",
            url: `https://other.invalid/${sha256}.png`,
            sha256,
          },
          { userId: other.id, provider: "BLOSSOM_SFS", url: safeUrl, sha256 },
        ],
      });
      const library = await listMediaForUser(owner.id, {
        skip: 0,
        take: 10,
        provider: "BLOSSOM_SFS",
      });
      expect(
        library.map((entry) => ({ userId: entry.userId, url: entry.url }))
      ).toEqual([{ userId: owner.id, url: safeUrl }]);
      const asset = await prisma.mediaAsset.create({
        data: {
          userId: owner.id,
          sha256,
          sourceMimeType: "image/png",
          sourceBytes: 123,
          status: "ready",
          sourceProvider: "BLOSSOM_SFS",
          variants: {
            create: {
              url: safeUrl,
              mimeType: "image/png",
              bytes: 123,
              provider: "BLOSSOM_SFS",
              variantKind: "original",
              status: "ready",
            },
          },
        },
        include: { variants: true },
      });
      route.pathname = `/media/${asset.id}/original`;
      async function cookieFor(userId: string) {
        const session = await createUserSession({
          request: new Request(route),
          userId,
          remember: false,
          redirectTo: "/",
        });
        return session.headers.getSetCookie()[0]?.split(";")[0] ?? "";
      }
      function load(cookie?: string) {
        return redirectMedia({
          request: new Request(route, {
            headers: cookie ? { Cookie: cookie } : {},
          }),
          params: { assetId: asset.id, variant: "original" },
          url: route,
          context: new RouterContextProvider(),
          pattern: "/media/:assetId/:variant",
        });
      }
      const ownerCookie = await cookieFor(owner.id);
      const otherCookie = await cookieFor(other.id);
      await expect(load()).resolves.toMatchObject({ status: 404 });
      await expect(load(otherCookie)).resolves.toMatchObject({ status: 404 });
      const response = await load(ownerCookie);
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe(safeUrl);
      expect(response.headers.get("cache-control")).toBe("private, no-store");

      const published = await prisma.post.create({
        data: {
          userId: owner.id,
          fileUrl: [route.href],
          publishedAt: new Date(),
          signedEvent: finalizeEvent(
            {
              kind: 1,
              created_at: Math.floor(Date.now() / 1000),
              tags: [],
              content: route.href,
            },
            generateSecretKey()
          ),
        },
      });
      // A foreign signed event attached to the owner's post does not disclose the asset.
      await expect(load()).resolves.toMatchObject({ status: 404 });
      await prisma.post.update({
        where: { id: published.id },
        data: {
          signedEvent: finalizeEvent(
            {
              kind: 1,
              created_at: Math.floor(Date.now() / 1000),
              tags: [],
              content: route.href,
            },
            signer
          ),
        },
      });
      const publicLink = await load();
      expect(publicLink.headers.get("location")).toBe(safeUrl);
      expect(publicLink.headers.get("cache-control")).toBe("private, no-store");

      await prisma.mediaVariant.updateMany({
        where: { assetId: asset.id },
        data: { url: `https://media.example.test/unapproved/${sha256}.png` },
      });
      const rejected = await load(ownerCookie);
      expect(rejected.status).toBe(404);
      expect(rejected.headers.get("location")).toBeNull();
      await expect(load()).resolves.toMatchObject({ status: 404 });
    } finally {
      env.BLOSSOM_SFS_PUBLIC_URL = initialBase;
      await prisma.user.deleteMany({
        where: { id: { in: [owner.id, other.id] } },
      });
    }
  });
});
