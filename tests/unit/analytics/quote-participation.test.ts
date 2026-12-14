import { describe, expect, it, vi } from "vitest";

import { loadQuoteParticipation } from "~/features/analytics/share-timeline.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));

const pubkey = "a".repeat(64);
const original = "b".repeat(64);
const quote = "c".repeat(64);
const body = {
  pubkey,
  original,
  quote,
  status: "covered",
  eligible: 10,
  engaged_again: 5,
};

describe("quote participation evidence", () => {
  it("keeps exact original and quote scope", async () => {
    vi.mocked(nostrmashRequest).mockResolvedValueOnce({ status: 200, body });
    expect(await loadQuoteParticipation(pubkey, original, quote)).toEqual(body);
    vi.mocked(nostrmashRequest).mockResolvedValueOnce({
      status: 200,
      body: { ...body, quote: original },
    });
    expect(await loadQuoteParticipation(pubkey, original, quote)).toBeNull();
  });

  it("rejects small outcomes and distinguishes a withheld split from a measured zero", async () => {
    vi.mocked(nostrmashRequest).mockResolvedValueOnce({
      status: 200,
      body: { ...body, engaged_again: 7 },
    });
    expect(await loadQuoteParticipation(pubkey, original, quote)).toBeNull();
    vi.mocked(nostrmashRequest).mockResolvedValueOnce({
      status: 200,
      body: { ...body, status: "split_withheld", engaged_again: null },
    });
    expect(await loadQuoteParticipation(pubkey, original, quote)).toMatchObject(
      { eligible: 10, engaged_again: null }
    );
    vi.mocked(nostrmashRequest).mockResolvedValueOnce({
      status: 200,
      body: { ...body, engaged_again: 0 },
    });
    expect(await loadQuoteParticipation(pubkey, original, quote)).toMatchObject(
      { eligible: 10, engaged_again: 0 }
    );
  });
});
