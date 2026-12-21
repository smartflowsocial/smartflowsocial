/** @vitest-environment jsdom */

import { render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";

import { AnalyticsFollowerTrendsPage } from "~/features/analytics/AnalyticsFollowerTrendsPage";
import type { FollowerTrends } from "~/features/analytics/follower-trends.server";

const point = {
  index: 29,
  count: 42,
  checkedAt: "2026-10-28T07:00:00.000Z",
  checkLabel: "Oct 28, 2026, 9:00 AM",
  date: "Oct 28, 2026",
};

function show(audiencePoints: FollowerTrends["audiencePoints"]) {
  const data: FollowerTrends = {
    timezone: "Europe/Riga",
    through: "2026-10-28",
    today: "2026-10-28",
    length: 30,
    invalidDate: false,
    label: "Sep 29 – Oct 28, 2026",
    fromLabel: "Sep 29, 2026",
    throughLabel: "Oct 28, 2026",
    previous: "2026-09-28",
    next: null,
    first: point,
    latest: point,
    change: null,
    points: [point],
    current: null,
    comparisonHeld: false,
    audiencePoints,
  };
  const router = createMemoryRouter([
    { path: "/", element: <AnalyticsFollowerTrendsPage data={data} /> },
  ]);
  render(<RouterProvider router={router} />);
}

describe("versioned audience history display", () => {
  it("keeps the existing indexed follower view when the versioned feature is off", () => {
    show(null);
    expect(
      screen.getByRole("heading", { name: "Indexed followers" })
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Versioned audience history" })
    ).not.toBeInTheDocument();
  });

  it("shows a real zero and a qualified gap in separate columns", () => {
    show([
      {
        checkedAt: point.checkedAt,
        checkLabel: point.checkLabel,
        observed: { status: "ready", count: 0 },
        qualified: { status: "pending" },
      },
    ]);
    const section = screen.getByRole("region", {
      name: "Versioned audience history",
    });
    const table = within(section).getByRole("table");
    const columns = within(table).getAllByRole("columnheader");
    expect(columns.map((column) => column.textContent)).toEqual([
      "Checked",
      "Observed followers",
      "Qualified followers",
    ]);
    const cells = within(table).getAllByRole("cell");
    expect(cells.slice(1).map((cell) => cell.textContent)).toEqual([
      "0",
      "Pending",
    ]);
  });
});
