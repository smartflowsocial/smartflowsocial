import { z } from "zod";

import { readContentFilters } from "./content-catalog";
import {
  readContentMilestones,
  readContentPostAge,
} from "./content-insights.server";
import { buildContentPreview } from "./content-preview";
import {
  getTrackedContent,
  listContentPage,
} from "./data/content-catalog.server";
import { milestoneMetrics } from "./milestones";
import { postAgeRows } from "./post-age";

const event = z.string().regex(/^[0-9a-f]{64}$/);
const metricSchema = z.enum(milestoneMetrics);

export async function loadNoteComparison(
  userId: string,
  pubkey: string,
  params: URLSearchParams
) {
  const left = event.safeParse(params.get("left")).data;
  const right = event.safeParse(params.get("right")).data;
  const metric = metricSchema.safeParse(params.get("metric")).data ?? "replies";
  const horizon = params.get("range") === "30d" ? 720 : 48;
  const list = await listContentPage(
    userId,
    readContentFilters(new URLSearchParams({ format: "note" })),
    50
  );
  const catalog = new Map(list.map((note) => [note.nostrEventId, note]));
  const missing = [...new Set([left, right])].filter(
    (id): id is string => id !== undefined && !catalog.has(id)
  );
  const extra = await Promise.all(
    missing.map((id) => getTrackedContent(userId, id))
  );
  for (const note of extra) {
    if (note?.kind === 1) catalog.set(note.nostrEventId, note);
  }
  const notes = Array.from(catalog.values(), (note) => {
    const preview = buildContentPreview(note.kind, note.contentExcerpt);
    return {
      id: note.nostrEventId,
      date: note.eventCreatedAt?.toISOString() ?? null,
      caption: preview.caption.slice(0, 60) || preview.label,
    };
  });
  const requested = params.has("left") && params.has("right");
  const error =
    requested &&
    (!left ||
      !right ||
      left === right ||
      !catalog.has(left) ||
      !catalog.has(right))
      ? "Choose two different notes from this profile."
      : null;
  const selections = {
    left: left && catalog.has(left) ? left : "",
    right: right && catalog.has(right) ? right : "",
  };
  const view = { notes, metric, horizon, error, ...selections } as const;
  if (!left || !right || error) return { ...view, comparison: null };
  const read = async (id: string) => {
    const [curve, checkpoints] = await Promise.all([
      readContentPostAge(pubkey, id),
      readContentMilestones(pubkey, id),
    ]);
    return postAgeRows(
      curve ? { series: curve.series, peers: [] } : null,
      checkpoints.filter((point) => point.id === id),
      metric,
      horizon
    );
  };
  const [first, second] = await Promise.all([read(left), read(right)]);
  return {
    ...view,
    comparison: first.map((point, index) => ({
      ...point,
      second: second[index]?.value ?? null,
      secondCovered: second[index]?.covered ?? false,
    })),
  };
}

export type NoteComparisonView = Awaited<ReturnType<typeof loadNoteComparison>>;
