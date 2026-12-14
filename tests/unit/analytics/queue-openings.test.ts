import { describe, expect, it } from "vitest";

import { forecastRecurringQueueOpening } from "~/features/posts/scheduling/services/schedulers";

const account = { userId: "creator", userTimezone: "Europe/Riga" };

describe("Analytics queue opening forecast", () => {
  it("finds empty time before a later scheduled post", () => {
    const forecast = forecastRecurringQueueOpening({
      ...account,
      scheduleType: "FIXED_SLOTS",
      scheduleConfig: { slots: ["17:00", "19:00", "21:00"] },
      now: new Date("2026-12-13T14:00:00Z"),
      occupied: [
        new Date("2026-12-13T15:00:30Z"),
        new Date("2026-12-13T19:00:00Z"),
      ],
    });
    expect(forecast?.next?.toISOString()).toBe("2026-12-13T17:00:00.000Z");
  });

  it("uses the queue's local weekday and wall clock across daylight saving", () => {
    const forecast = forecastRecurringQueueOpening({
      ...account,
      scheduleType: "WEEKLY_SLOTS",
      scheduleConfig: { weeklySlots: [{ dayOfWeek: 0, time: "09:00" }] },
      now: new Date("2026-03-28T15:00:00Z"),
      occupied: [],
    });
    expect(forecast?.next?.toISOString()).toBe("2026-03-29T06:00:00.000Z");
  });
});
