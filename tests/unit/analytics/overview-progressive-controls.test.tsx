import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";

import { AnalyticsPerformanceOverview } from "~/features/analytics/AnalyticsPerformanceOverview";
import { weeklyWindow } from "~/features/analytics/weekly-window.server";

const window = weeklyWindow("UTC", new Date("2026-12-13T16:00:00Z"));

function renderOverview(query: URLSearchParams) {
  const days = window.days.map((day, index) => ({
    start: day.startsAt,
    end: day.startsAt + 86400,
    coverage: "covered" as const,
    posts: 1,
    replies: index,
    reactions: 10,
    reposts: index + 1,
    interactions: 11 + 2 * index,
  }));
  const router = createMemoryRouter(
    [
      {
        path: "/dashboard/analytics",
        element: (
          <AnalyticsPerformanceOverview
            window={window}
            paid
            data={{
              days,
              previous: null,
              leaders: [],
              measuredAt: "2026-12-13T16:00:00Z",
            }}
            support={{ sats: null, receipts: null, covered: false }}
            replies={{ value: null, covered: true }}
          />
        ),
      },
    ],
    { initialEntries: [`/dashboard/analytics?${query}`] }
  );
  return renderToStaticMarkup(<RouterProvider router={router} />);
}

describe("Overview without client scripts", () => {
  it("serves metric and day controls with normal GET submissions and keeps the selected review", () => {
    const day = window.days[3]!;
    const markup = renderOverview(
      new URLSearchParams({
        chartMetric: "reposts",
        chartDay: String(day.startsAt),
        period: "2026-11-30",
        review: "saved-review",
      })
    );
    expect(markup).toContain('method="get"');
    expect(markup).toContain('name="chartMetric"');
    expect(markup).toContain('value="reposts" selected=""');
    expect(
      markup
        .match(/<button[^>]+>/g)
        ?.find(
          (button) =>
            button.includes('name="chartDay"') &&
            button.includes(`value="${day.startsAt}"`)
        )
    ).toContain('aria-pressed="true"');
    expect(markup).toContain('name="review" value="saved-review"');
    expect(markup).toContain("Apply metric");
    expect(markup).toContain("4 reposts");
  });
});
