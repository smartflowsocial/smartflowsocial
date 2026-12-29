import { generateSecretKey, getPublicKey } from "nostr-tools";
import { RouterContextProvider } from "react-router";
import { afterEach, describe, expect, it } from "vitest";

import {
  commitAuthenticatedSession,
  getUser,
} from "~/features/auth/session.server";
import {
  createDraftGroup,
  findDraftGroupByIdAndUser,
  updateDraftGroup,
} from "~/features/posts/repositories/draft-data.server";
import {
  deleteTemplate,
  getTemplateById,
  updateTemplate,
} from "~/features/templates/repositories/template-data.server";
import { prisma } from "~/lib/prisma.server";
import { loader as listTemplates } from "~/routes/api.dashboard.templates";

const userIds: string[] = [];

async function fixtureUser() {
  const user = await prisma.user.create({
    data: { npub: getPublicKey(generateSecretKey()) },
  });
  userIds.push(user.id);
  return user;
}

describe.skipIf(process.env["SKIP_DATABASE_TESTS"] === "true")(
  "application tenant ownership",
  () => {
    afterEach(async () => {
      await prisma.user.deleteMany({
        where: { id: { in: userIds.splice(0) } },
      });
    });

    it("keeps wallet ciphertext and signer fallback data out of the shared session user", async () => {
      const fixture = await fixtureUser();
      await prisma.user.update({
        where: { id: fixture.id },
        data: {
          encryptedNwc: "fixture wallet ciphertext",
          primarySignerProfile: {
            type: "nip46",
            method: "bunker_input",
            bunkerInput: "fixture pairing value",
          },
        },
      });
      const session = await prisma.session.create({
        data: {
          userId: fixture.id,
          pubkey: fixture.npub,
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      const cookie =
        (await commitAuthenticatedSession(session.id)).split(";")[0] ?? "";
      const profile = await getUser(
        new Request("https://app.example.test/", {
          headers: { Cookie: cookie },
        })
      );
      expect(profile).toMatchObject({ id: fixture.id });
      expect(profile).not.toHaveProperty("encryptedNwc");
      expect(profile).not.toHaveProperty("primarySignerProfile");
      const stored = await prisma.user.findUnique({
        where: { id: fixture.id },
      });
      expect(stored?.encryptedNwc).toBe("fixture wallet ciphertext");
      expect(stored?.primarySignerProfile).toMatchObject({
        bunkerInput: "fixture pairing value",
      });
    });

    it("scopes draft reads and writes to the owner", async () => {
      const owner = await fixtureUser();
      const neighbor = await fixtureUser();
      const draft = await createDraftGroup(owner.id);

      await expect(
        findDraftGroupByIdAndUser(draft.id, owner.id)
      ).resolves.toMatchObject({
        id: draft.id,
      });
      await expect(
        findDraftGroupByIdAndUser(draft.id, neighbor.id)
      ).resolves.toBeNull();
      await expect(
        updateDraftGroup(draft.id, neighbor.id, { updatedAt: new Date(0) })
      ).rejects.toMatchObject({ code: "P2025" });
      await expect(
        findDraftGroupByIdAndUser(draft.id, owner.id)
      ).resolves.toMatchObject({
        updatedAt: draft.updatedAt,
      });
    });

    it("omits a different account's template from the normal signed-in API and rejects its mutation", async () => {
      const owner = await fixtureUser();
      const neighbor = await fixtureUser();
      const template = await prisma.template.create({
        data: { userId: owner.id, name: "private fixture template" },
      });
      const session = await prisma.session.create({
        data: {
          userId: neighbor.id,
          pubkey: neighbor.npub,
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      const cookie =
        (await commitAuthenticatedSession(session.id)).split(";")[0] ?? "";
      const url = new URL("https://app.example.test/api/dashboard/templates");
      const response = await listTemplates({
        request: new Request(url, { headers: { Cookie: cookie } }),
        url,
        params: {},
        pattern: url.pathname,
        context: new RouterContextProvider(),
      });
      expect(response.status).toBe(200);
      expect(await response.text()).not.toContain(template.name);
      await expect(
        getTemplateById({ id: template.id, userId: neighbor.id })
      ).resolves.toBeNull();
      await expect(
        updateTemplate({
          id: template.id,
          userId: neighbor.id,
          name: "changed",
        })
      ).rejects.toMatchObject({ code: "P2025" });
      await expect(
        deleteTemplate({ id: template.id, userId: neighbor.id })
      ).rejects.toMatchObject({ code: "P2025" });
      await expect(
        getTemplateById({ id: template.id, userId: owner.id })
      ).resolves.toMatchObject({
        name: template.name,
      });
    });
  }
);
