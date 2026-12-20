import { useCallback } from "react";
import { toast } from "react-hot-toast";
import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { Link, useLoaderData } from "react-router";

import { Button } from "~/components/ui/button";
import { getContestPublicPageData } from "~/features/contest";
import { poweredByBrand } from "~/lib/brand";
import {
  buildSeoMeta,
  pageTitle,
  SEO_PUBLIC_CONTEST_FALLBACK_DESCRIPTION,
  siteOriginFromMatches,
} from "~/lib/seo";

export async function loader({ params }: LoaderFunctionArgs) {
  const id = params["id"];
  if (!id) throw new Response("Not found", { status: 404 });
  const data = await getContestPublicPageData(id);
  if (!data) throw new Response("Not found", { status: 404 });
  return data;
}

export const meta: MetaFunction<typeof loader> = ({
  loaderData: data,
  matches,
  params,
}) => {
  const siteOrigin = siteOriginFromMatches(matches);
  const id = params["id"] ?? "";
  const baseMeta = {
    robots: "index, follow" as const,
    canonicalPath: `/contest/${id}`,
    ogType: "article" as const,
    includeAuthor: true,
  };
  if (!data) {
    return buildSeoMeta(
      {
        title: pageTitle("Contest"),
        description: SEO_PUBLIC_CONTEST_FALLBACK_DESCRIPTION,
        ...baseMeta,
      },
      { siteOrigin }
    );
  }
  const rawTitle = data.title.trim();
  const title = pageTitle(rawTitle ? rawTitle : "Contest");
  const summaryLines = data.publicSummaryLines;
  const description =
    summaryLines && summaryLines.length > 0
      ? summaryLines.join(" ").slice(0, 200)
      : SEO_PUBLIC_CONTEST_FALLBACK_DESCRIPTION;
  return buildSeoMeta(
    {
      title,
      description,
      ...baseMeta,
    },
    { siteOrigin }
  );
};

export default function PublicContestPageRoute() {
  const data = useLoaderData<typeof loader>();

  const copyLines = useCallback((lines: string[] | null, label: string) => {
    if (!lines?.length) return;
    void (async () => {
      try {
        await navigator.clipboard.writeText(lines.join("\n"));
        toast.success(`${label} copied`);
      } catch {
        toast.error("Copy failed");
      }
    })();
  }, []);

  const isCompleted = data.status === "COMPLETED";

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">{data.title}</h1>
        <p className="text-text-secondary text-sm">
          {data.status} · ranked by {data.rankingMetric.toLowerCase()} · ends{" "}
          {new Date(data.contestEndAt).toLocaleString()}
        </p>
        <p className="text-sm">
          {isCompleted
            ? `Final results · top ${data.winnerCount} winners · ${data.plannedPayoutSats.toLocaleString()} sats planned.`
            : `Reply to the source post before the deadline. Top ${data.winnerCount} winners split ${data.plannedPayoutSats.toLocaleString()} sats.`}
        </p>
        {data.sourceNoteId ? (
          <a
            href={`https://njump.me/${data.sourceNoteId}`}
            className="text-link hover:text-link-hover text-sm hover:underline"
            target="_blank"
            rel="noreferrer"
          >
            Open source post
          </a>
        ) : (
          <span className="text-text-secondary text-sm">
            No source post linked
          </span>
        )}
      </header>

      {isCompleted && data.publicSummaryLines ? (
        <section className="border-border bg-surface space-y-3 rounded-lg border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Public summary</h2>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  copyLines(data.publicSummaryLines, "Summary");
                }}
              >
                Copy summary
              </Button>
              {data.fairnessProofLines ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    copyLines(data.fairnessProofLines, "Fairness proof");
                  }}
                >
                  Copy fairness proof
                </Button>
              ) : null}
            </div>
          </div>
          {data.eligibleEntries != null ? (
            <p className="text-text-secondary text-xs">
              Eligible entries (snapshot):{" "}
              {data.eligibleEntries.toLocaleString()}
            </p>
          ) : null}
          <pre className="bg-surface-hover/30 max-h-48 overflow-auto rounded-md p-3 text-xs whitespace-pre-wrap">
            {data.publicSummaryLines.join("\n")}
          </pre>
        </section>
      ) : null}

      <section className="border-border bg-surface rounded-lg border p-4">
        <h2 className="mb-3 text-sm font-semibold">Leaderboard</h2>
        {data.eligibilityUnavailable ? (
          <p role="status" className="text-text-secondary text-sm">
            Leaderboard unavailable while relationship eligibility is
            unresolved.
          </p>
        ) : data.rows.length === 0 ? (
          <p className="text-text-secondary text-sm">No entries yet.</p>
        ) : (
          <ul className="space-y-2">
            {data.rows.map((row) => (
              <li
                key={row.entryEventId}
                className="border-border bg-canvas rounded-md border p-3"
              >
                <p className="text-sm font-medium">
                  #{row.rank} · {row.authorPubkey.slice(0, 12)}…
                </p>
                <p className="text-text-secondary text-xs">
                  score {row.score} · {row.replySnippet ?? "(no text)"}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <footer className="text-text-secondary text-xs">
        {poweredByBrand} ·{" "}
        <Link to="/dashboard/contests" className="hover:underline">
          Create your own contest
        </Link>
      </footer>
    </div>
  );
}
