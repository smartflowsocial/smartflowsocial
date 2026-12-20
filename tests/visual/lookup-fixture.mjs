import { fixtureTime } from "./fixture-time.mjs";

export const lookupNote = {
  id: "d".repeat(64),
  kind: 1,
  pubkey: "e".repeat(64),
  created_at: Math.floor(fixtureTime.getTime() / 1000) - 3600,
  content: "Synthetic note for browser qualification",
  tags: [],
};
