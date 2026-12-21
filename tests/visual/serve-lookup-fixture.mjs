import { createServer } from "node:http";

import { lookupNote } from "./lookup-fixture.mjs";

const counts = {
  reaction_count: 0,
  reply_count: 0,
  repost_count: 0,
  zap_count: 0,
  zap_msats: 0,
};
const routes = new Map([
  [`GET /api/v1/events/${lookupNote.id}`, { event: lookupNote }],
  [`GET /api/v1/events/${lookupNote.id}/counts`, counts],
  [
    `GET /api/v1/threads/${lookupNote.id}`,
    { event: lookupNote, replies: [], ancestors: [] },
  ],
  [
    `GET /api/v1/users/${lookupNote.pubkey}/summary`,
    { profile: { display_name: "Fixture author" } },
  ],
  ["POST /api/v1/profiles/batch", { profiles: [] }],
]);

async function requestedEvents(request) {
  const bytes = [];
  for await (const chunk of request) bytes.push(chunk);
  try {
    const payload = JSON.parse(Buffer.concat(bytes).toString("utf8"));
    return {
      events:
        Array.isArray(payload.ids) && payload.ids.includes(lookupNote.id)
          ? [lookupNote]
          : [],
    };
  } catch {
    return { events: [] };
  }
}

createServer(async (request, response) => {
  const path = new URL(request.url, "http://127.0.0.1:3999").pathname;
  const body =
    request.method === "POST" && path === "/api/v1/events/batch"
      ? await requestedEvents(request)
      : routes.get(`${request.method} ${path}`);
  response.writeHead(body ? 200 : 503, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body ?? { error: "Fixture source unavailable" }));
}).listen(3999, "127.0.0.1");
