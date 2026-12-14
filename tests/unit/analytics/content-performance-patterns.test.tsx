import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";

import { AnalyticsContentPerformancePage } from "~/features/analytics/AnalyticsContentPerformancePage";
import { readContentPerformancePattern } from "~/features/analytics/content-performance-patterns";
import type { ContentPerformancePatternsView } from "~/features/analytics/data/content-performance-patterns.server";

const scope = {
  from: "2026-03-01",
  to: "2026-04-30",
  start: new Date("2026-02-28T22:00:00Z"),
  end: new Date("2026-04-30T21:00:00Z"),
  error: null,
  timezone: "Europe/Riga",
  sampled: false,
};
const note = {
  eventId: "a".repeat(64),
  publishedAt: "2026-03-20T00:00:00Z",
  format: "image",
  lastDay: "",
  preview: null,
  evidenceFrom: null,
};

function renderPage(data: ContentPerformancePatternsView) {
  const router = createMemoryRouter(
    [
      {
        path: "/dashboard/analytics",
        element: <AnalyticsContentPerformancePage data={data} />,
      },
    ],
    { initialEntries: ["/dashboard/analytics"] }
  );
  return renderToStaticMarkup(<RouterProvider router={router} />);
}

describe("content performance patterns", () => {
  it("falls back to the breakout lens and rejects prototype property names", () => {
    expect(readContentPerformancePattern(null)).toBe("breakout");
    expect(readContentPerformancePattern("constructor")).toBe("breakout");
    expect(readContentPerformancePattern("evergreen")).toBe("evergreen");
  });

  it("shows a real zero in a below-usual comparison and preserves the date filter", () => {
    const view = renderPage({
      ...scope,
      pattern: "below-usual",
      works: [{ ...note, value: 0, median: 8, quartile: 6, peers: 12 }],
    });
    expect(view).toContain("0 interactions in the first 24 hours");
    expect(view).toContain("lower quartile 6");
    expect(view).toContain(
      "lens=evergreen&amp;from=2026-03-01&amp;to=2026-04-30"
    );
    expect(view).toContain("Review evidence");
  });

  it("describes empty history without treating unknown days as quiet", () => {
    const view = renderPage({ ...scope, pattern: "resurfacing", works: [] });
    expect(view).toContain("No posts qualified");
    expect(view).toContain("Incomplete or mismatched relay coverage");
  });
});
