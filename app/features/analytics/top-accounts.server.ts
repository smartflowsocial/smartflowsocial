import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";
import { env } from "~/lib/env.server";

import { accountSorts } from "./top-accounts";
import type { ReviewWindow } from "./weekly-review";

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.int().nonnegative();
const ranking = z.object({
  pubkey: hex,
  start: count,
  end: count,
  accounts: count,
  regular: count.nullable(),
  rows: z
    .array(
      z.object({
        name: z.enum(accountSorts),
        actor: hex,
        event: hex,
        work: hex,
        latest: count,
        evidence_at: count,
        works: count,
        days: count,
        replies: count,
        reactions: count,
        reposts: count,
        quotes: count,
      })
    )
    .max(50),
});

const profileTable = z.object({
  profiles: z.array(
    z.object({
      pubkey: hex,
      profile: z
        .object({
          display_name: z.string().nullish(),
          name: z.string().nullish(),
          picture: z.string().nullish(),
        })
        .nullish(),
    })
  ),
});

export function topAccountsEnabled() {
  return Boolean(env.NOSTRMASH_CREATOR_ANALYTICS_TOKEN?.trim());
}

export async function loadTopAccounts(pubkey: string, window: ReviewWindow) {
  const serviceToken = env.NOSTRMASH_CREATOR_ANALYTICS_TOKEN?.trim();
  if (!serviceToken || !hex.safeParse(pubkey).success) return null;
  const query = new URLSearchParams();
  for (const boundary of [
    ...window.days.map((day) => day.startsAt),
    window.end,
  ]) {
    query.append("boundary", String(boundary));
  }
  const rankings = await nostrmashRequest(
    `/api/v1/authors/${pubkey}/analytics/accounts?${query}`,
    { timeoutMs: 5300, serviceToken }
  );
  const data = ranking.safeParse(
    rankings?.status === 200 ? rankings.body : null
  ).data;
  if (
    data?.pubkey !== pubkey ||
    data.start !== window.start ||
    data.end !== window.end
  )
    return null;
  const actors = [...new Set(data.rows.map((row) => row.actor))];
  const response = actors.length
    ? await nostrmashRequest("/api/v1/profiles/batch", {
        method: "POST",
        body: JSON.stringify({ pubkeys: actors }),
        timeoutMs: 1200,
      })
    : null;
  const profiles =
    profileTable.safeParse(response?.status === 200 ? response.body : null).data
      ?.profiles ?? [];
  const metadata = new Map(
    profiles.map(({ pubkey, profile }) => [pubkey, profile])
  );
  return {
    ...data,
    rows: data.rows.map((row) => {
      const profile = metadata.get(row.actor);
      const name = [profile?.display_name, profile?.name]
        .map((label) => label?.trim())
        .find(Boolean);
      return {
        ...row,
        nameLabel: name?.slice(0, 100) ?? null,
        picture: profile?.picture?.startsWith("https://")
          ? profile.picture
          : null,
      };
    }),
  };
}

export type TopAccountsView = NonNullable<
  Awaited<ReturnType<typeof loadTopAccounts>>
>;
