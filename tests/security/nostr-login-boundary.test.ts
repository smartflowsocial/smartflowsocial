import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  SimplePool,
} from "nostr-tools";
import type { EventTemplate } from "nostr-tools";
import { BunkerSigner } from "nostr-tools/nip46";
import {
  createCookieSessionStorage,
  RouterContextProvider,
} from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  canonicalLoginMessage,
  LOGIN_EVENT_KIND,
} from "~/features/auth/login-message";
import { loginChallengeCookie } from "~/features/auth/login-proof.server";
import { Nip07Signer, Nip46Signer } from "~/features/auth/nostr-signer.client";
import {
  getSessionPubkey,
  getUserId,
  requireSession,
} from "~/features/auth/session.server";
import { env } from "~/lib/env.server";
import { prisma } from "~/lib/prisma.server";
import { action as issueChallenge } from "~/routes/auth.nostr.challenge";
import { action as verifyChallenge } from "~/routes/auth.nostr.verify";

const { getCompleteProfile } = vi.hoisted(() => ({
  getCompleteProfile: vi.fn(async () => ({ nostrProfile: {} })),
}));

vi.mock("~/features/auth/profile.server", () => ({
  getCompleteProfile,
  LOGIN_FLOW_PRIMAL_FETCH_BUDGET_MS: 100,
}));

const origin = "https://login.example.test";
const otherOrigin = "https://another-install.example.test";
const key = generateSecretKey();
const pubkey = getPublicKey(key);
const challengeIds: string[] = [];

function post(
  path: string,
  body: unknown,
  cookie?: string,
  site = origin,
  source = site
) {
  const url = new URL(path, site);
  const request = new Request(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: source,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify(body),
  });
  return {
    request,
    params: {},
    context: new RouterContextProvider(),
    url,
    pattern: path,
  };
}

function cookieFrom(response: Response, prefix: string) {
  return response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith(prefix))
    ?.split(";")[0];
}

async function begin() {
  const response = await issueChallenge(
    post("/auth/nostr/challenge", { pubkey })
  );
  expect(response.status).toBe(200);
  const challenge = (await response.json()) as {
    challengeId: string;
    nonce: string;
    expiresAt: string;
  };
  challengeIds.push(challenge.challengeId);
  const cookie = cookieFrom(response, "__nostr_login=");
  expect(cookie).toBeDefined();
  const event: EventTemplate = {
    kind: LOGIN_EVENT_KIND,
    created_at: Math.floor(Date.now() / 1000),
    tags: [],
    content: canonicalLoginMessage({
      origin,
      nonce: challenge.nonce,
      expiresAtIso: challenge.expiresAt,
    }),
  };
  return { ...challenge, cookie, event };
}

function finish(
  challengeId: string,
  signedEvent: unknown,
  cookie?: string,
  site?: string
) {
  return verifyChallenge(
    post("/auth/nostr/verify", { challengeId, signedEvent }, cookie, site)
  );
}

async function expectRejected(response: Response) {
  expect(response.status).toBeGreaterThanOrEqual(400);
  expect(response.status).toBeLessThan(500);
  expect(cookieFrom(response, "__session=")).toBeUndefined();
  expect(await prisma.session.count({ where: { pubkey } })).toBe(0);
  const request = new Request(origin + "/dashboard", {
    headers: { Cookie: response.headers.getSetCookie().join("; ") },
  });
  await expect(requireSession(request)).rejects.toMatchObject({ status: 302 });
}

describe.skipIf(process.env["SKIP_DATABASE_TESTS"] === "true")(
  "Nostr login boundary",
  () => {
    afterEach(async () => {
      vi.unstubAllGlobals();
      await prisma.loginChallenge.deleteMany({
        where: { id: { in: challengeIds.splice(0) } },
      });
      await prisma.user.deleteMany({ where: { npub: pubkey } });
    });

    it.each(["NIP-07", "NIP-46"])(
      "authenticates a proof from a %s signer",
      async (method) => {
        const challenge = await begin();
        const signEvent = async (event: EventTemplate) =>
          finalizeEvent(event, key);
        let signedEvent;
        if (method === "NIP-07") {
          vi.stubGlobal("window", { nostr: { signEvent } });
          try {
            signedEvent = await new Nip07Signer().signEvent(challenge.event);
          } finally {
            vi.unstubAllGlobals();
          }
        } else {
          const pool = new SimplePool();
          const fixture = BunkerSigner.fromBunker(
            generateSecretKey(),
            { relays: ["ws://127.0.0.1:1"], pubkey, secret: null },
            { pool }
          );
          vi.spyOn(fixture, "sendRequest").mockImplementationOnce(
            async (method) => {
              expect(method).toBe("sign_event");
              return JSON.stringify(await signEvent(challenge.event));
            }
          );
          signedEvent = await new Nip46Signer({
            inner: fixture,
            pool,
          }).signEvent(challenge.event);
        }
        const response = await finish(
          challenge.challengeId,
          signedEvent,
          challenge.cookie
        );
        expect(response.status).toBe(200);
        const cookie = cookieFrom(response, "__session=");
        expect(cookie).toBeDefined();
        const request = new Request(origin + "/dashboard", {
          headers: { Cookie: cookie ?? "" },
        });
        await expect(requireSession(request)).resolves.toMatchObject({
          pubkey,
        });
      }
    );

    it.each([
      "missing signature",
      "incorrect signature",
      "incorrect event ID",
      "modified signed event",
      "different identity",
      "wrong kind",
      "stale timestamp",
      "future timestamp",
      "different signed origin",
      "malformed event",
    ])("rejects a proof with %s", async (defect) => {
      const challenge = await begin();
      const signed = finalizeEvent(challenge.event, key);
      const alternateKey = generateSecretKey();
      const variants: Record<string, unknown> = {
        "missing signature": { ...signed, sig: undefined },
        "incorrect signature": {
          ...signed,
          sig: finalizeEvent(challenge.event, alternateKey).sig,
          verified: true,
        },
        "incorrect event ID": {
          ...signed,
          id: finalizeEvent(challenge.event, alternateKey).id,
        },
        "modified signed event": { ...signed, tags: [["test", "changed"]] },
        "different identity": finalizeEvent(challenge.event, alternateKey),
        "wrong kind": finalizeEvent({ ...challenge.event, kind: 1 }, key),
        "stale timestamp": finalizeEvent(
          { ...challenge.event, created_at: 1 },
          key
        ),
        "future timestamp": finalizeEvent(
          { ...challenge.event, created_at: challenge.event.created_at + 120 },
          key
        ),
        "different signed origin": finalizeEvent(
          {
            ...challenge.event,
            content: challenge.event.content.replace(origin, otherOrigin),
          },
          key
        ),
        "malformed event": { ...signed, tags: null },
      };
      await expectRejected(
        await finish(challenge.challengeId, variants[defect], challenge.cookie)
      );
    });

    it("rejects malformed, missing, expired, and consumed challenge requests", async () => {
      const challenge = await begin();
      const signed = finalizeEvent(challenge.event, key);
      await expectRejected(
        await verifyChallenge(post("/auth/nostr/verify", null))
      );
      await expectRejected(
        await finish(challenge.challengeId, null, challenge.cookie)
      );
      const missingCookie = await loginChallengeCookie.serialize({
        id: "absent",
        origin,
      });
      await expectRejected(
        await finish("absent", signed, missingCookie.split(";")[0])
      );
      await prisma.loginChallenge.update({
        where: { id: challenge.challengeId },
        data: { expiresAt: new Date(0) },
      });
      await expectRejected(
        await finish(challenge.challengeId, signed, challenge.cookie)
      );
      const consumed = await begin();
      await prisma.loginChallenge.update({
        where: { id: consumed.challengeId },
        data: { consumedAt: new Date() },
      });
      await expectRejected(
        await finish(
          consumed.challengeId,
          finalizeEvent(consumed.event, key),
          consumed.cookie
        )
      );
    });

    it("binds the signed nonce to the issuing browser and origin", async () => {
      const first = await begin();
      const second = await begin();
      const signed = finalizeEvent(first.event, key);
      await expectRejected(await finish(first.challengeId, signed));
      await expectRejected(
        await finish(first.challengeId, signed, second.cookie)
      );
      await expectRejected(
        await finish(first.challengeId, signed, first.cookie, otherOrigin)
      );
      await expectRejected(
        await finish(second.challengeId, signed, second.cookie)
      );
      await expectRejected(
        await verifyChallenge(
          post(
            "/auth/nostr/verify",
            { challengeId: first.challengeId, signedEvent: signed },
            first.cookie,
            origin,
            otherOrigin
          )
        )
      );
    });

    it("rechecks expiration at consumption after profile lookup", async () => {
      const challenge = await begin();
      getCompleteProfile.mockImplementationOnce(async () => {
        await prisma.loginChallenge.update({
          where: { id: challenge.challengeId },
          data: { expiresAt: new Date(0) },
        });
        return { nostrProfile: {} };
      });
      await expectRejected(
        await finish(
          challenge.challengeId,
          finalizeEvent(challenge.event, key),
          challenge.cookie
        )
      );
    });

    it("commits one session when two requests try to consume the same challenge", async () => {
      const challenge = await begin();
      const signed = finalizeEvent(challenge.event, key);
      const responses = await Promise.all([
        finish(challenge.challengeId, signed, challenge.cookie),
        finish(challenge.challengeId, signed, challenge.cookie),
      ]);
      const issued = responses.filter((response) => response.ok);
      expect(issued).toHaveLength(1);
      expect(
        responses.filter((response) => cookieFrom(response, "__session="))
      ).toEqual(issued);
      expect(await prisma.session.count({ where: { pubkey } })).toBe(1);
    });

    it("denies previously signed cookies even if the old session row is still active", async () => {
      const user = await prisma.user.create({ data: { npub: pubkey } });
      const row = await prisma.session.create({
        data: {
          userId: user.id,
          pubkey,
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      const storage = createCookieSessionStorage<{ sessionId: string }>({
        cookie: { name: "__session", secrets: [env.SESSION_SECRET] },
      });
      const session = await storage.getSession();
      session.set("sessionId", row.id);
      const cookie = (await storage.commitSession(session)).split(";")[0] ?? "";
      const request = new Request(origin + "/dashboard", {
        headers: { Cookie: cookie },
      });
      await expect(requireSession(request)).rejects.toMatchObject({
        status: 302,
      });
      await expect(getUserId(request)).resolves.toBeUndefined();
      await expect(getSessionPubkey(request)).resolves.toBeUndefined();
    });
  }
);
