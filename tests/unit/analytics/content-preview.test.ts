import { describe, expect, it, vi } from "vitest";

import { buildContentPreview } from "~/features/analytics/content-preview";
import { readContentPreviews } from "~/features/analytics/content-preview.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));
vi.mock("~/lib/env.server", () => ({
  env: { BLOSSOM_SFS_API_URL: "https://blossom.example.test/api" },
}));
vi.mock("~/lib/redis-cache.server", () => ({
  getOrSetJson: ({ compute }: { compute: () => Promise<unknown> }) => compute(),
}));

const origin = "https://blossom.example.test";
const url = `${origin}/${"1".repeat(64)}.jpg`;
const alternate = `https://elsewhere.example.test/${"2".repeat(64)}.jpg`;
const creator = "a".repeat(64);
const note = "c".repeat(64);

describe("Analytics content previews", () => {
  it("uses signed image metadata for the thumbnail and an available alt description", () => {
    expect(
      buildContentPreview(
        1,
        `${url}\nA day by the river.`,
        [
          [
            "imeta",
            `url ${url}`,
            "m image/jpeg",
            "alt Orange boat on the water",
          ],
        ],
        [origin]
      )
    ).toEqual({
      caption: "A day by the river.",
      label: "Photo note",
      thumbnail: { url, alt: "Orange boat on the water" },
      warning: null,
    });
  });

  it("uses a compact fallback for media-only notes and preserves regular links", () => {
    expect(buildContentPreview(1, url)).toMatchObject({
      label: "Photo note",
      caption: "",
      thumbnail: null,
    });
    expect(
      buildContentPreview(
        1,
        `Example https://elsewhere.example.test/article ${alternate}`,
        [],
        [origin]
      )
    ).toMatchObject({
      caption: "Example https://elsewhere.example.test/article",
      thumbnail: null,
    });
    expect(
      buildContentPreview(1, `${origin}/${"1".repeat(64)}.mp4`, [], [origin])
    ).toMatchObject({ label: "Video note", thumbnail: null });
  });

  it("suppresses flagged media and avoids thumbnails for credentialed or non-Blossom paths", () => {
    expect(
      buildContentPreview(
        1,
        url,
        [["content-warning", "Flashing images"]],
        [origin]
      )
    ).toEqual({
      caption: "",
      thumbnail: null,
      warning: "Flashing images",
      label: "Note",
    });
    expect(
      buildContentPreview(1, `${origin}/redirect.jpg`, [], [origin]).thumbnail
    ).toBeNull();
    expect(
      buildContentPreview(
        1,
        url.replace("https://", "https://name@"),
        [],
        [origin]
      ).thumbnail
    ).toBeNull();
    expect(
      buildContentPreview(
        30023,
        "Full article body",
        [["title", "The title"]],
        [origin]
      ).caption
    ).toBe("The title");
  });

  it("only accepts requested events that belong to the selected creator", async () => {
    vi.mocked(nostrmashRequest).mockResolvedValueOnce({
      status: 200,
      body: {
        events: [
          { id: note, kind: 1, pubkey: creator, content: url, tags: [] },
          {
            id: "b".repeat(64),
            kind: 1,
            pubkey: creator,
            content: alternate,
            tags: [],
          },
          {
            id: "d".repeat(64),
            kind: 1,
            pubkey: "f".repeat(64),
            content: alternate,
            tags: [],
          },
        ],
      },
    });
    const result = await readContentPreviews(creator, [note, "d".repeat(64)]);
    expect(Object.keys(result)).toEqual([note]);
    expect(result[note]?.thumbnail).toMatchObject({ url });
  });

  it("uses the canonical event read and public Blossom origin on the managed app", async () => {
    vi.stubEnv("SFS_DEPLOYMENT_MODE", "hosted");
    const managedPhoto = `https://blossom.smartflow.social/${"3".repeat(64)}.jpg`;
    try {
      vi.mocked(nostrmashRequest).mockResolvedValueOnce({
        status: 200,
        body: {
          event: {
            id: note,
            kind: 1,
            pubkey: creator,
            content: managedPhoto,
            tags: [],
          },
        },
      });
      const result = await readContentPreviews(creator, [note], true);
      expect(result[note]?.thumbnail?.url).toBe(managedPhoto);
      expect(nostrmashRequest).toHaveBeenLastCalledWith(
        `/api/v1/events/${note}`,
        { timeoutMs: 1200 }
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
