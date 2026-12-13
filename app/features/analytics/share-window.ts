export const shareWindows = [1, 6, 24] as const;
export type ShareWindow = (typeof shareWindows)[number];

export function readShareWindow(value: string | null): ShareWindow {
  return shareWindows.find((hours) => String(hours) === value) ?? 24;
}
