import { describe, expect, it, vi } from "vitest";

import { loadMetricDictionary } from "~/features/analytics/metric-dictionary.server";
import { readWeeklyProvenance } from "~/features/analytics/weekly-coverage";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));

const weekly = {
  measurement: {
    source: "nostrmash",
    dictionary_version: "1",
    projection_version: "weekly-v3",
  },
  measured_at: "2026-12-12T07:40:00Z",
  coverage: {
    retained_from: 1794293658,
    conversations_reason: "indexed_scope_confirmed",
    support_reason: "projection_pending",
  },
};

const metric = {
  id: "note-replies",
  label: "Replies on a note",
  unit: "events",
  subject: "Note or article",
  time_basis: "lifetime",
  definition: "A root note can include all descendants in the thread.",
  policy: "Other notes use their direct reply count.",
};
const dictionary = {
  source: "nostrmash",
  version: "1",
  notes: "Indexed scope.",
  metrics: [metric],
};

describe("Analytics metric dictionary", () => {
  it("uses the current shared definitions to distinguish note and window scope", async () => {
    vi.mocked(nostrmashRequest).mockResolvedValue({
      status: 200,
      body: dictionary,
    });
    expect(await loadMetricDictionary()).toEqual(dictionary);
    expect(nostrmashRequest).toHaveBeenLastCalledWith(
      "/api/v1/analytics/metrics",
      {
        timeoutMs: 1800,
      }
    );
  });

  it("omits a malformed or duplicate catalog while preserving the overview", async () => {
    for (const body of [
      { ...dictionary, source: "other" },
      { ...dictionary, metrics: [metric, metric] },
      { ...dictionary, metrics: [{ ...metric, id: "#foreign" }] },
    ]) {
      vi.mocked(nostrmashRequest).mockResolvedValue({ status: 200, body });
      expect(await loadMetricDictionary()).toBeNull();
    }
    vi.mocked(nostrmashRequest).mockResolvedValue(null);
    expect(await loadMetricDictionary()).toBeNull();
  });
});

describe("weekly coverage provenance", () => {
  it("keeps the original source measurement on both fresh and saved results", () => {
    expect(readWeeklyProvenance(weekly, "covered", "observed")).toEqual(weekly);
    expect(
      readWeeklyProvenance({ provenance: weekly }, "covered", "pending")
    ).toEqual(weekly);
  });

  it("rejects contradictory coverage detail and tolerates older records", () => {
    expect(readWeeklyProvenance(weekly, "pending", "covered")).toBeNull();
    expect(readWeeklyProvenance(weekly, "covered", "limited")).toBeNull();
    expect(readWeeklyProvenance({}, "observed", "observed")).toBeNull();
  });

  it("preserves retention and size limits without treating either as zero", () => {
    const coverage = {
      ...weekly.coverage,
      conversations_reason: "outside_retention",
      support_reason: "evidence_limit",
    };
    expect(
      readWeeklyProvenance({ ...weekly, coverage }, "pending", "limited")
    ).toMatchObject({ coverage });
  });
});
