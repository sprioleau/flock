import { resolveSurfaceBackgroundColor, ROOT_BLOCK_ID, type EmailDocument, type GlobalStyles } from "@flock/email-sdk";
import { parseHexColor } from "./brand-kit-extraction/color-utils";

/*
  "In this email" colors for the shared color picker: every color the draft
  already uses, so a person can reuse one with a click instead of hunting
  for its hex.

  Sources:
  - the resolved globals, each distinct color once (email and content background, text, link,
    button and divider colors);
  - every block property whose key ends in `Color` (backgrounds, text,
    borders, divider lines);
  - a section's surface background when it has no explicit inner
    background (the surface is what the reader sees).

  Ranked by how often a color appears, ties going to block colors (picked
  on purpose) before globals, deduped by
  exact #rrggbb and capped so the row stays one glance wide.
*/

export const MAX_EMAIL_COLORS = 8;

function toHex(color: unknown): string | null {
  if (typeof color !== "string") {
    return null;
  }
  const rgb = parseHexColor(color.trim());
  if (rgb === null) {
    return null;
  }
  return `#${rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

export function collectEmailColors({
  doc,
  globals,
  limit = MAX_EMAIL_COLORS,
}: {
  doc: EmailDocument;
  globals: Required<GlobalStyles>;
  limit?: number;
}): string[] {
  const counts = new Map<string, { count: number; order: number }>();
  const add = (color: unknown): void => {
    const hex = toHex(color);
    if (hex === null) {
      return;
    }
    const existing = counts.get(hex);
    if (existing === undefined) {
      counts.set(hex, { count: 1, order: counts.size });
    } else {
      existing.count += 1;
    }
  };

  const root = doc[ROOT_BLOCK_ID];
  const rootGlobals = root?.type === "root" ? root.properties.globals : undefined;
  for (const block of Object.values(doc)) {
    if (block.type === "root") {
      continue;
    }
    const properties = block.properties as Record<string, unknown>;
    for (const [key, value] of Object.entries(properties)) {
      if (key.endsWith("Color")) {
        add(value);
      }
    }
    if (block.type === "section" && block.properties.innerBackgroundColor === undefined) {
      add(resolveSurfaceBackgroundColor({ globals: rootGlobals, surface: block.properties.surface }));
    }
  }

  /*
    Globals come after blocks so an explicit pick wins a tie. A global
    counts once however many roles share it (white is often the
    content background, button text and more): presence, not weight. Backgrounds lead, since they are what a section
    or block most often matches.
  */
  const globalColors = new Set<string>();
  const globalEntries = Object.entries(globals).sort(
    ([a], [b]) => Number(b.includes("Background")) - Number(a.includes("Background")),
  );
  for (const [key, value] of globalEntries) {
    const hex = key.endsWith("Color") ? toHex(value) : null;
    if (hex !== null && !globalColors.has(hex)) {
      globalColors.add(hex);
      add(hex);
    }
  }

  return [...counts.entries()]
    .sort(([, a], [, b]) => b.count - a.count || a.order - b.order)
    .slice(0, limit)
    .map(([hex]) => hex);
}
