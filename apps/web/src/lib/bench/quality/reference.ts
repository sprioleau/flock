import { findSections, parseHtml, type El, type Parsed } from "./html";
import { estimateScreens } from "./screens";
import {
  documentLeaves,
  hasImageShape,
  sectionColors,
  isSameColor,
  type DocumentLeaf,
} from "./structure";
import {
  bodyFontWords,
  countRealImages,
  isShapeDividerSection,
  isSampleImage,
} from "./rules";
import { contentImages } from "./structure";
import type { Rgba } from "./color";

/*
  Reference ranges: what a scored folder looks like next to what 55 real,
  well-designed marketing emails look like (the Email Love audit of
  2026-12-15, ~/dev/flock/docs/email-love-audit-2026-12-15). They are
  reported, not scored: a folder that differs from them is not wrong, it is
  different, and the reader decides.
*/
export const AUDIT_REFERENCE = {
  emails: 55,
  sansBodyShare: 49 / 55,
  /*
    Image-led emails: median 7 images over 3.55 screens.
  */
  imagesPerScreen: 7 / 3.55,
  /*
    Square is the default in 35 of 55; the other 20 shape at least one image.
  */
  shapedImageShare: 20 / 55,
  transitions: {
    total: 154,
    rule: 53 / 154,
    color: 40 / 154,
    shaped: 5 / 154,
  },
} as const;

export type TransitionKind = "rule" | "color" | "shaped" | "none";

export interface DocumentReference {
  screens: number;
  contentImages: number;
  /*
    "sans" or "serif" by the larger share of body words; null with no body copy.
  */
  bodyFont: "sans" | "serif" | null;
  hasShapedImage: boolean;
  transitions: TransitionKind[];
}

type SectionKind = "shape" | "rule" | "content";

function kindOf(parsed: Parsed, section: El): SectionKind {
  if (isShapeDividerSection(parsed, section)) return "shape";
  const leaves = documentLeaves(section);
  return leaves.length > 0 && leaves.every((leaf) => leaf.kind === "hr")
    ? "rule"
    : "content";
}

function leavesOf(section: El): DocumentLeaf[] {
  return documentLeaves(section);
}

function bandOf(section: El): { color: Rgba | null; photo: boolean } {
  const colors = sectionColors(section);
  return {
    color: colors.hasBackgroundImage ? null : (colors.inner ?? colors.outer),
    photo: colors.hasBackgroundImage,
  };
}

/*
  The transition between every pair of neighbouring content sections: a shaped
  divider section between them, a plain rule (a rule-only section, or a rule
  at the seam), a change of band color or photo, or nothing but whitespace.
*/
export function classifyTransitions(parsed: Parsed): TransitionKind[] {
  const sections = findSections(parsed);
  const kinds = sections.map((section) => kindOf(parsed, section));
  const out: TransitionKind[] = [];
  let previous: El | null = null;
  let between: SectionKind[] = [];
  sections.forEach((section, index) => {
    const kind = kinds[index]!;
    if (kind !== "content") {
      between.push(kind);
      return;
    }
    if (previous !== null) {
      const above = leavesOf(previous);
      const below = leavesOf(section);
      const bandA = bandOf(previous);
      const bandB = bandOf(section);
      if (between.includes("shape")) out.push("shaped");
      else if (
        between.includes("rule") ||
        above.at(-1)?.kind === "hr" ||
        below[0]?.kind === "hr"
      )
        out.push("rule");
      else if (
        bandA.photo !== bandB.photo ||
        (bandA.color !== null &&
          bandB.color !== null &&
          !isSameColor(bandA.color, bandB.color))
      )
        out.push("color");
      else out.push("none");
    }
    previous = section;
    between = [];
  });
  return out;
}

export function describeReference(html: string): DocumentReference {
  const parsed = parseHtml(html);
  const words = bodyFontWords(parsed);
  const total = words.serif + words.sans;
  return {
    screens: estimateScreens(parsed),
    contentImages: countRealImages(parsed),
    bodyFont: total === 0 ? null : words.sans >= words.serif ? "sans" : "serif",
    hasShapedImage: contentImages(parsed, isSampleImage).some((image) =>
      hasImageShape(image.element),
    ),
    transitions: classifyTransitions(parsed),
  };
}

export interface ReferenceRanges {
  documents: number;
  sansShare: number | null;
  /*
    Median content images per estimated screen over image-led documents
    (three or more content images); null when none are.
  */
  medianImagesPerScreen: number | null;
  imageLedDocuments: number;
  shapedImageShare: number;
  transitionCount: number;
  transitionShare: Record<TransitionKind, number>;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function computeReferenceRanges(
  inputs: readonly DocumentReference[],
): ReferenceRanges {
  const withFont = inputs.filter((input) => input.bodyFont !== null);
  const imageLed = inputs.filter((input) => input.contentImages >= 3);
  const transitions = inputs.flatMap((input) => input.transitions);
  const share = (kind: TransitionKind): number =>
    transitions.length === 0
      ? 0
      : transitions.filter((value) => value === kind).length /
        transitions.length;
  return {
    documents: inputs.length,
    sansShare:
      withFont.length === 0
        ? null
        : withFont.filter((input) => input.bodyFont === "sans").length /
          withFont.length,
    medianImagesPerScreen: median(
      imageLed.map(
        (input) => input.contentImages / Math.max(0.1, input.screens),
      ),
    ),
    imageLedDocuments: imageLed.length,
    shapedImageShare:
      inputs.length === 0
        ? 0
        : inputs.filter((input) => input.hasShapedImage).length / inputs.length,
    transitionCount: transitions.length,
    transitionShare: {
      rule: share("rule"),
      color: share("color"),
      shaped: share("shaped"),
      none: share("none"),
    },
  };
}

function percent(value: number | null): string {
  return value === null ? "n/a" : `${Math.round(value * 100)}%`;
}

export function formatReferenceRanges(ranges: ReferenceRanges): string {
  if (ranges.documents === 0) return "";
  const ref = AUDIT_REFERENCE;
  const perScreen =
    ranges.medianImagesPerScreen === null
      ? "n/a"
      : ranges.medianImagesPerScreen.toFixed(1);
  const otherRef =
    1 - ref.transitions.rule - ref.transitions.color - ref.transitions.shaped;
  return `## Reference ranges

This set against ${ref.emails} real, well-designed marketing emails (Email Love audit, 2026-12-15). Reported, not scored. Screens are estimated from the HTML (see screens.ts), so images per screen is accurate to about 25 percent.

| Measure | This set | Audit |
| --- | ---: | ---: |
| Body copy in sans (share of ${ranges.documents} emails) | ${percent(ranges.sansShare)} | ${percent(ref.sansBodyShare)} |
| Median content images per screen (image-led: ${ranges.imageLedDocuments} emails with 3 or more) | ${perScreen} | ${ref.imagesPerScreen.toFixed(1)} |
| Emails with any shaped or rounded image | ${percent(ranges.shapedImageShare)} | ${percent(ref.shapedImageShare)} |
| Transitions: plain rule (of ${ranges.transitionCount}) | ${percent(ranges.transitionShare.rule)} | ${percent(ref.transitions.rule)} |
| Transitions: background color change | ${percent(ranges.transitionShare.color)} | ${percent(ref.transitions.color)} |
| Transitions: shaped divider | ${percent(ranges.transitionShare.shaped)} | ${percent(ref.transitions.shaped)} |
| Transitions: whitespace or other | ${percent(ranges.transitionShare.none)} | ${percent(otherRef)} |
`;
}
