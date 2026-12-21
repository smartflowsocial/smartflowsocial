import { appendFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { fixtureTime } from "./fixture-time.mjs";

const parentNpub = process.argv[2];
const database = new URL(process.env.DATABASE_URL);
if (
  !["localhost", "127.0.0.1"].includes(database.hostname) ||
  !database.pathname.endsWith("_test")
) {
  throw new Error(
    "Browser qualification requires a disposable loopback database"
  );
}
const requireApp = createRequire(resolve("package.json"));
const { Client } = requireApp("pg");
const { nip19 } = requireApp("nostr-tools");
const { parseCookie } = requireApp("cookie");
const { createUserSession } = await import(
  pathToFileURL(resolve("app/features/auth/session.server.ts")).href
);
const { ensureUserHasFreePlan } = await import(
  pathToFileURL(
    resolve("app/features/payments/data/payment-free-plan.server.ts")
  ).href
);

const client = new Client({ connectionString: database.href });
const childNpub = nip19.npubEncode("ab".repeat(32));
const childId = "synthetic-visual-child";
await client.connect();
try {
  const parent = await client.query('SELECT id FROM "User" WHERE npub = $1', [
    parentNpub,
  ]);
  const parentId = parent.rows[0]?.id;
  if (!parentId) throw new Error("Synthetic parent is missing");

  await client.query(
    `
    INSERT INTO "User" (id, npub, "updatedAt", "isEnabled", timezone, "isChild", "parentNpub", "hideFromLanding", "localeDefaultsAppliedAt")
    VALUES ($1, $2, $3, true, 'UTC', true, $4, true, $3)
  `,
    [childId, childNpub, fixtureTime, parentNpub]
  );
  // First render can load the dashboard layout and index in parallel. Give
  // the existing-account fixture its plan before both loaders use the frozen clock.
  await ensureUserHasFreePlan(childId);

  await client.query(
    `
    INSERT INTO "Post" (id, "userId", caption, content, "fileUrl", tags, "postType", "currentState", "publishedAt", "updatedAt")
    VALUES ('synthetic-visual-post', $1, $2, $2, '{}', '{}', 'TEXT', 'PUBLISHED', $3, $3)
  `,
    [parentId, "Synthetic published note", fixtureTime]
  );

  const sessions = {};
  async function sessionFor(userId) {
    const response = await createUserSession({
      request: new Request("http://127.0.0.1:3000/"),
      userId,
      remember: true,
      redirectTo: "/dashboard",
    });
    const cookie = parseCookie(
      response.headers.get("set-cookie") ?? ""
    ).__session;
    if (!cookie) throw new Error("Synthetic session was not issued");
    console.log(`::add-mask::${cookie}`);
    return cookie;
  }
  for (const browser of ["chromium", "firefox", "webkit"]) {
    for (const theme of ["light", "dark"]) {
      for (const device of ["desktop", "mobile"]) {
        sessions[`${browser}/${theme}/${device}`] = {
          parent: await sessionFor(parentId),
          child: await sessionFor(childId),
        };
      }
    }
  }
  // GitHub receives only disposable credentials, and each cookie is masked above.
  await appendFile(
    process.env.GITHUB_ENV,
    `VISUAL_SWITCH_SESSIONS=${JSON.stringify(sessions)}\nVISUAL_PARENT_NPUB=${parentNpub}\nVISUAL_CHILD_NPUB=${childNpub}\n`
  );
} finally {
  await client.end();
}
