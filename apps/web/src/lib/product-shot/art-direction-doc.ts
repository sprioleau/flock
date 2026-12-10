import { MAX_IMAGE_STYLE_DOC_LENGTH } from "@/lib/brand-kit-extraction/assemble-image-style-doc";
import {
  getProductShotPreset,
  isProductShotStyleId,
  type ProductShotStyleId,
} from "./presets";

/*
  The brand's art direction lives in its image style doc (image-style.md) as
  one plain section, readable by a person and by the agent (the doc already
  rides the agent's per-request brand context):

    ## Art Direction

    - Product shot style: Gradient glow (`gradient-glow`)
    - Look: A deep brand gradient with ...
    - Use: Present product UI screenshots and product photos ...

  The backticked id is the machine-readable part; everything else is prose
  for people. Writing replaces only this section and keeps the rest of the
  document byte for byte.
*/

export const ART_DIRECTION_HEADING = "Art Direction";

const SECTION_HEADING_PATTERN = /^##\s+art\s+direction\s*$/im;
const STYLE_LINE_PATTERN = /product[ -]shot style:[^\n]*?`([a-z0-9-]+)`/i;

export function formatArtDirectionSection(styleId: ProductShotStyleId): string {
  const preset = getProductShotPreset(styleId);
  return [
    `## ${ART_DIRECTION_HEADING}`,
    "",
    `- Product shot style: ${preset.name} (\`${preset.id}\`)`,
    `- Look: ${preset.description}`,
    "- Use: Present product UI screenshots and product photos as composed hero art in this style, never as a raw screenshot. The real image is placed as-is on brand colors; it is never redrawn.",
  ].join("\n");
}

/*
  [start, end) of the Art Direction section (heading through the line
  before the next `## ` heading), or null.
*/
function findSectionRange(markdown: string): { start: number; end: number } | null {
  const match = SECTION_HEADING_PATTERN.exec(markdown);
  if (match === null) {
    return null;
  }
  const start = match.index;
  const afterHeading = start + match[0].length;
  const nextHeading = /^##\s/m.exec(markdown.slice(afterHeading));
  return { start, end: nextHeading === null ? markdown.length : afterHeading + nextHeading.index };
}

/*
  The chosen product-shot style recorded in the doc, or null when the doc
  has no Art Direction section or names an unknown style.
*/
export function readArtDirectionStyleId(markdown: string | null | undefined): ProductShotStyleId | null {
  if (markdown === null || markdown === undefined) {
    return null;
  }
  const range = findSectionRange(markdown);
  if (range === null) {
    return null;
  }
  const styleId = STYLE_LINE_PATTERN.exec(markdown.slice(range.start, range.end))?.[1]?.toLowerCase();
  return isProductShotStyleId(styleId) ? styleId : null;
}

export type WriteArtDirectionResult =
  | { isOk: true; markdown: string }
  | { isOk: false; message: string };

/*
  The doc with its Art Direction section set to `styleId`: replaced in
  place when present, appended at the end otherwise.
*/
export function writeArtDirectionStyle({
  markdown,
  styleId,
}: {
  markdown: string | null | undefined;
  styleId: ProductShotStyleId;
}): WriteArtDirectionResult {
  const current = markdown ?? "";
  const section = formatArtDirectionSection(styleId);
  const range = findSectionRange(current);
  let next: string;
  if (range === null) {
    const trimmed = current.trimEnd();
    next = trimmed.length === 0 ? section : `${trimmed}\n\n${section}`;
  } else {
    const before = current.slice(0, range.start);
    const after = current.slice(range.end);
    next = `${before}${section}${after.length > 0 ? `\n\n${after.replace(/^\s+/, "")}` : ""}`;
  }
  if (next.length > MAX_IMAGE_STYLE_DOC_LENGTH) {
    return {
      isOk: false,
      message: `The image style guidance is too long to add the art direction (${MAX_IMAGE_STYLE_DOC_LENGTH.toLocaleString("en-US")} characters at most). Shorten it, then choose a style again.`,
    };
  }
  return { isOk: true, markdown: next };
}
