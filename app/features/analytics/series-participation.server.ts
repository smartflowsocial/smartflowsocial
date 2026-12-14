import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

import { selectedAnalyticsWeek, weeklyWindow } from "./weekly-window.server";

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const topicSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)
  .refine((value) => !/^\d+$/.test(value));
const count = z.int().min(0).max(10_000);
const acrossResponse = z.object({
  prior_topic: topicSchema,
  status: z.enum([
    "covered",
    "unconfirmed",
    "unavailable",
    "limited",
    "suppressed",
    "split_withheld",
  ]),
  prior_accounts: count.nullable(),
  accounts: count.nullable(),
  returning: count.nullable(),
});
const status = z.enum([
  "covered",
  "observed",
  "pending",
  "unavailable",
  "limited",
]);
const topicsResponse = z.object({
  pubkey: hex,
  items: z
    .array(
      z.object({ hashtag: topicSchema, usage_count: z.int().nonnegative() })
    )
    .max(12),
});
const seriesResponse = z.object({
  pubkey: hex,
  topic: topicSchema,
  definition: z.literal("series-direct-replies-v1"),
  start: z.int().positive(),
  end: z.int().positive(),
  lookback_start: z.int().positive(),
  captured_at: z.iso.datetime({ offset: true }),
  status,
  lookback_status: status,
  suppressed: z.boolean(),
  accounts: count.nullable(),
  multiple_notes: count.nullable(),
  returning: count.nullable(),
  first_observed: count.nullable(),
  installment_count: count.nullable(),
  installments: z
    .array(
      z.object({
        id: hex,
        at: z.int().positive().max(253402300799),
        excerpt: z.string().max(320),
        replies: count.min(1),
      })
    )
    .max(8),
  across_series: acrossResponse.optional().catch(undefined),
});

type Series = z.infer<typeof seriesResponse>;

function verifiedAcross(
  series: Series | null | undefined,
  target: string | undefined
) {
  const across = series?.across_series;
  if (!across || across.prior_topic !== target) return null;
  const { accounts, prior_accounts: prior, returning, status } = across;
  if (status !== "covered" && status !== "split_withheld") {
    return accounts === null && prior === null && returning === null
      ? across
      : null;
  }
  const visible = (count: number) => count === 0 || count >= 5;
  if (
    accounts === null ||
    prior === null ||
    !visible(accounts) ||
    !visible(prior)
  )
    return null;
  if (status === "split_withheld") return returning === null ? across : null;
  return returning !== null &&
    visible(returning) &&
    visible(accounts - returning) &&
    visible(prior - returning)
    ? across
    : null;
}

function isCoherent(series: Series) {
  const {
    accounts,
    installment_count: notes,
    installments,
    returning,
    first_observed: first,
    multiple_notes: multiple,
  } = series;
  const available = series.status === "covered" || series.status === "observed";
  if (accounts === null) {
    return (
      series.suppressed === available &&
      notes === null &&
      installments.length === 0 &&
      returning === null &&
      first === null &&
      multiple === null
    );
  }
  if (
    !available ||
    series.suppressed ||
    notes === null ||
    (accounts > 0 && accounts < 5) ||
    (accounts === 0 && series.status !== "covered")
  )
    return false;
  if (
    (accounts === 0) !== (notes === 0) ||
    installments.length !== Math.min(notes, 8) ||
    new Set(installments.map((item) => item.id)).size !== installments.length
  )
    return false;
  const visibleSplit = (value: number) =>
    value <= accounts &&
    (value === 0 || value >= 5) &&
    (value === accounts || accounts - value >= 5);
  if (
    multiple !== null &&
    (!visibleSplit(multiple) ||
      (multiple > 0 && notes < 2) ||
      (multiple === 0 && series.status !== "covered"))
  )
    return false;
  if (returning === null || first === null) return returning === first;
  return (
    series.status === "covered" &&
    series.lookback_status === "covered" &&
    visibleSplit(returning) &&
    returning + first === accounts
  );
}

export async function loadSeriesParticipation(
  pubkey: string,
  timezone: string | null,
  params: URLSearchParams,
  now = new Date()
) {
  const anchor = selectedAnalyticsWeek(timezone, params.get("period"), now);
  const latest = anchor?.window ?? weeklyWindow(timezone, now);
  const previous = params.get("week") === "previous";
  const current = previous
    ? weeklyWindow(latest.timezone, new Date(latest.start * 1000))
    : latest;
  const priorWeek = weeklyWindow(
    current.timezone,
    new Date(current.start * 1000)
  );
  const lookback = weeklyWindow(
    current.timezone,
    new Date(priorWeek.start * 1000)
  );
  const input =
    params.get("topic")?.trim().replace(/^#/, "").trim().toLowerCase() ?? "";
  const requested = topicSchema.safeParse(input).data;
  const invalid = input !== "" && !requested;
  const priorInput =
    params.get("prior_topic")?.trim().replace(/^#/, "").trim().toLowerCase() ??
    "";
  const prior = topicSchema.safeParse(priorInput).data;
  const base = `/api/v1/authors/${pubkey}/analytics`;
  const read = async <T>(
    tail: string,
    schema: z.ZodType<T>,
    timeoutMs = 2000
  ) => {
    const result = await nostrmashRequest(`${base}/${tail}`, {
      timeoutMs,
    });
    return schema.safeParse(result?.status === 200 ? result.body : null).data;
  };
  const readSeries = async (topic: string) => {
    const query = new URLSearchParams({
      topic,
      start: String(current.start),
      end: String(current.end),
      lookback_start: String(lookback.start),
    });
    const compare = prior && prior !== topic;
    if (compare) query.set("prior_topic", prior);
    const series = await read(
      `series-participation?${query}`,
      seriesResponse,
      compare ? 5300 : 2000
    );
    return series?.pubkey === pubkey &&
      series.topic === topic &&
      series.start === current.start &&
      series.end === current.end &&
      series.lookback_start === lookback.start &&
      isCoherent(series)
      ? series
      : null;
  };
  const [discovered, specified] = await Promise.all([
    read("topics?window=30d&limit=12", topicsResponse),
    requested ? readSeries(requested) : null,
  ]);
  const suggestions =
    discovered?.pubkey === pubkey
      ? discovered.items
          .filter((item) => item.usage_count >= 2)
          .map((item) => item.hashtag)
      : [];
  const topic = requested ?? (!invalid ? suggestions[0] : undefined) ?? "";
  const series = requested || !topic ? specified : await readSeries(topic);
  const calendar = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeZone: current.timezone,
  });
  const checkedAt = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: current.timezone,
  });
  return {
    current,
    period: anchor?.from ?? null,
    previous,
    lookbackStart: lookback.start,
    lookbackLabel: calendar.formatRange(
      lookback.start * 1000,
      (current.start - 1) * 1000
    ),
    checkedLabel: series
      ? checkedAt.format(new Date(series.captured_at))
      : null,
    publishedLabels: Object.fromEntries(
      (series?.installments ?? []).map(({ id, at }) => [
        id,
        calendar.format(at * 1000),
      ])
    ),
    topic,
    invalid,
    priorInput,
    invalidPrior: Boolean(priorInput && (!prior || prior === topic)),
    across: verifiedAcross(series, prior),
    suggestions,
    series,
  };
}

export type SeriesParticipationView = Awaited<
  ReturnType<typeof loadSeriesParticipation>
>;
