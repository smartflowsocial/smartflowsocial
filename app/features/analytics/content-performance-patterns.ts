export const contentPerformancePatterns = {
  breakout: "Breakout",
  "below-usual": "Below usual",
  evergreen: "Evergreen",
  resurfacing: "Resurfacing",
} as const;

export type ContentPerformancePattern = keyof typeof contentPerformancePatterns;

export function readContentPerformancePattern(
  value: string | null
): ContentPerformancePattern {
  return value && Object.hasOwn(contentPerformancePatterns, value)
    ? (value as ContentPerformancePattern)
    : "breakout";
}
