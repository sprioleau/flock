/*
  The accent colors an agent can wear. Presence labels print white text on
  the agent's color, so every swatch clears the WCAG 4.5:1 contrast for
  normal text against white.
*/
export const PERSONA_COLOR_PALETTE: readonly string[] = [
  "#e11d48", /* rose (Tone Police default) */
  "#0f766e", /* teal (Styling Recommender default) */
  "#b45309", /* amber */
  "#15803d", /* green */
  "#c026d3", /* fuchsia */
  "#475569", /* slate */
];

function getRelativeLuminance(hexColor: string): number {
  const channels = [1, 3, 5].map((start) => {
    const value = Number.parseInt(hexColor.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

/*
  Contrast ratio of white text on a #rrggbb background.
*/
export function getContrastWithWhite(hexColor: string): number {
  return 1.05 / (getRelativeLuminance(hexColor) + 0.05);
}
