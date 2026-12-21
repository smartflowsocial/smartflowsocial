import { setImmediate } from "node:timers/promises";

import { describe, expect, it } from "vitest";

import { streamLoaderData } from "~/lib/remix/stream-loader-data.server";

describe("streamLoaderData", () => {
  it("preserves the original promise and its result", async () => {
    const data = Promise.resolve("ready");
    const streamed = streamLoaderData(data);

    expect(streamed).toBe(data);
    await expect(streamed).resolves.toBe("ready");
  });

  it("observes an early failure and preserves it for a later consumer", async () => {
    const failure = new Error("Page data unavailable");
    const streamed = streamLoaderData(Promise.reject(failure));

    await setImmediate();
    await expect(streamed).rejects.toBe(failure);
  });
});
