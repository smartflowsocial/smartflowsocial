export interface ContentPreview {
  caption: string;
  label: string;
  thumbnail: { url: string; alt: string } | null;
  warning: string | null;
}

const mediaType = {
  jpg: "photo",
  jpeg: "photo",
  png: "photo",
  gif: "photo",
  webp: "photo",
  avif: "photo",
  mp4: "video",
  webm: "video",
  mov: "video",
} as const;

function mediaFormat(value: string) {
  const match = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(value);
  const extension = match?.[1]?.toLowerCase();
  return extension && Object.hasOwn(mediaType, extension)
    ? mediaType[extension as keyof typeof mediaType]
    : null;
}

function excerpt(value: string) {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > 280 ? `${text.slice(0, 277)}…` : text;
}

function safeURL(raw: string): URL | null {
  if (raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password
      ? url
      : null;
  } catch {
    return null;
  }
}

export function buildContentPreview(
  kind: number,
  content: string,
  tags: ReadonlyArray<readonly string[]> = [],
  thumbnailOrigin: string | null = null
): ContentPreview {
  const notice = tags.find((tag) => tag[0] === "content-warning");
  const base = kind === 30023 ? "Article" : "Note";
  if (notice) {
    return {
      caption: "",
      label: base,
      thumbnail: null,
      warning: excerpt(notice[1] ?? "") || "Sensitive content",
    };
  }
  const attachments = new Map<
    string,
    { format: "photo" | "video"; alt: string }
  >();
  for (const [kind, ...values] of tags) {
    if (kind !== "imeta" && kind !== "image") continue;
    const first = values[0] ?? "";
    const field = (name: string) =>
      values
        .find((value) => value.startsWith(`${name} `))
        ?.slice(name.length + 1);
    const src = field("url") ?? first;
    const url = safeURL(src);
    const mime = field("m");
    const format = mime?.startsWith("image/")
      ? "photo"
      : mime?.startsWith("video/")
        ? "video"
        : mediaFormat(src);
    if (url && format)
      attachments.set(url.href, { format, alt: excerpt(field("alt") ?? "") });
  }
  const caption = content.replace(/https?:\/\/[^\s<>]+/gi, (token) => {
    const src = token.replace(/[)\].,;!?]+$/, "");
    const url = safeURL(src);
    const format = mediaFormat(src);
    if (!url || (!format && !attachments.has(url.href))) return token;
    if (format && !attachments.has(url.href))
      attachments.set(url.href, { format, alt: "" });
    return token.slice(src.length).replace(/^[.,;!?]+$/, "");
  });
  const title =
    kind === 30023 ? tags.find((tag) => tag[0] === "title")?.[1] : undefined;
  const heading = title?.trim();
  const summary = excerpt(
    heading === undefined || heading === "" ? caption : heading
  );
  const first = [...attachments.values()][0];
  const label =
    kind === 30023
      ? base
      : first?.format === "photo"
        ? "Photo note"
        : first?.format === "video"
          ? "Video note"
          : base;
  for (const [src, attachment] of attachments) {
    const url = safeURL(src);
    if (
      thumbnailOrigin &&
      url?.origin === thumbnailOrigin &&
      attachment.format === "photo" &&
      /^\/[0-9a-f]{64}(?:\.(?:png|jpe?g|gif|webp|avif))?$/i.test(
        url.pathname
      ) &&
      !url.search &&
      !url.hash
    ) {
      return {
        caption: summary,
        label,
        thumbnail: { url: src, alt: attachment.alt },
        warning: null,
      };
    }
  }
  return {
    caption: summary,
    label,
    thumbnail: null,
    warning: null,
  };
}
