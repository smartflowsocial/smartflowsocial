import { expect, it } from "vitest";

import fixture from "../../fixtures/analytics/weekly-v3.json";

import { parseWeeklyEvidence } from "~/features/analytics/weekly-evidence.server";
import {
  selectWeeklyInsight,
  weeklyActivities,
  weeklyTotals,
} from "~/features/analytics/weekly-review";
import { weeklyWindow } from "~/features/analytics/weekly-window.server";

it("reconciles NostrMash's weekly projection through a 169-hour local week", () => {
  const window = weeklyWindow(fixture.timezone, new Date(fixture.now));
  expect(window.end - window.start).toBe(169 * 3600);
  const evidence = parseWeeklyEvidence(
    fixture.expected,
    fixture.expected.pubkey,
    window
  );
  expect(evidence?.provenance?.measurement.projection_version).toBe(
    "weekly-v3"
  );
  if (!evidence) throw new Error("NostrMash fixture failed to parse");
  const { lead, recency, ...totals } = fixture.creatorView;
  expect(weeklyTotals(evidence, window)).toMatchObject(totals);
  const ranked = selectWeeklyInsight(
    weeklyActivities(evidence, window),
    "highlights",
    [],
    {
      conversations: true,
      support: true,
    }
  );
  expect(ranked.ranked[0]?.id).toBe(lead);
  expect(ranked.recency).toBe(recency);
  expect(
    evidence.support.items.filter((receipt) => receipt.public_sender)
  ).toHaveLength(1);
});

it("accepts a source correction for the same dates and rejects duplicate rows", () => {
  const window = weeklyWindow(fixture.timezone, new Date(fixture.now));
  const evidence = parseWeeklyEvidence(
    fixture.corrected,
    fixture.expected.pubkey,
    window
  );
  if (!evidence)
    throw new Error("NostrMash correction fixture failed to parse");
  expect(evidence.revision).not.toBe(fixture.expected.revision);
  expect(weeklyTotals(evidence, window)).toMatchObject({
    replies: 1,
    receipts: 3,
    sats: 49,
  });

  const duplicate = {
    ...fixture.expected,
    conversations: {
      ...fixture.expected.conversations,
      items: [
        fixture.expected.conversations.items[0],
        fixture.expected.conversations.items[0],
      ],
    },
  };
  expect(
    parseWeeklyEvidence(duplicate, fixture.expected.pubkey, window)
  ).toBeNull();
});
