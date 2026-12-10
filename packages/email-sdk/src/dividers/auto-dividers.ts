import type { AddSectionOperation, Operation } from "../operations/ops";
import { DEFAULT_GLOBAL_STYLES, type GlobalStyles } from "../schema/globals";
import type { RandomFn } from "../schema/ids";
import {
  buildDividerSection,
  buildDividerSpec,
  getIsContrastingSeam,
  getSeamColors,
  type DividerStyle,
} from "./divider-section";

/*
  Dividers a composed draft gets on its own. A new draft's sections arrive as
  one addSection op each; wherever two neighbors sit on clearly different
  backgrounds (a brand band against the white ground), a divider in the
  draft's one style goes in between, so every slant in the email runs the
  same way. Seams between look-alike backgrounds and seams next to a photo
  background are left alone, and a draft gets only a few dividers so the
  shapes stay an accent.
*/

export const AUTO_DIVIDER_CHOICES = ["auto", "none", "slant", "curve", "wave", "zigzag"] as const;

export type AutoDividerChoice = (typeof AUTO_DIVIDER_CHOICES)[number];

export const MAX_AUTO_DIVIDERS_PER_DRAFT = 3;

/*
  "auto" varies the style across the drafts of one request, so options do
  not all look alike, and keeps one style within each draft.
*/
const AUTO_STYLES_BY_DRAFT_INDEX: readonly DividerStyle[] = [
  { shape: "slant", direction: "down" },
  { shape: "curve", direction: "down" },
  { shape: "slant", direction: "up" },
];

export function resolveAutoDividerStyle({
  choice,
  draftIndex,
}: {
  choice: AutoDividerChoice | undefined;
  draftIndex: number;
}): DividerStyle | null {
  switch (choice) {
    case "none":
      return null;
    case undefined:
    case "auto":
      return AUTO_STYLES_BY_DRAFT_INDEX[draftIndex % AUTO_STYLES_BY_DRAFT_INDEX.length]!;
    case "slant":
    case "curve":
    case "wave":
    case "zigzag":
      return { shape: choice, direction: "down" };
  }
}

function getHasBackgroundImage(op: AddSectionOperation): boolean {
  return op.section.properties.backgroundImageUrl !== undefined;
}

/*
  Returns the ops with divider sections inserted and every addSection index
  renumbered to the new reading order. Ops other than addSection (the
  leading applyTheme) keep their place.
*/
export function insertAutoDividers({
  ops,
  style,
  globals,
  usedIds,
  random = Math.random,
}: {
  ops: readonly Operation[];
  style: DividerStyle | null;
  globals: GlobalStyles | undefined;
  usedIds: Set<string>;
  random?: RandomFn;
}): { ops: Operation[]; dividerCount: number } {
  if (style === null) {
    return { ops: [...ops], dividerCount: 0 };
  }
  const contentWidth = globals?.contentWidth ?? DEFAULT_GLOBAL_STYLES.contentWidth;
  const result: Operation[] = [];
  let previous: AddSectionOperation | undefined;
  let dividerCount = 0;
  let documentIndex = 0;
  for (const op of ops) {
    if (op.name !== "addSection") {
      result.push(op);
      continue;
    }
    if (previous !== undefined && dividerCount < MAX_AUTO_DIVIDERS_PER_DRAFT) {
      const colors = getSeamColors({ globals, above: previous.section, below: op.section });
      const isEligible =
        !getHasBackgroundImage(previous) &&
        !getHasBackgroundImage(op) &&
        getIsContrastingSeam(colors.topColor, colors.bottomColor);
      if (isEligible) {
        const spec = buildDividerSpec({ style, colors });
        for (let attempt = 0; attempt < 8; attempt += 1) {
          const built = buildDividerSection({
            spec,
            contentWidth,
            ...(colors.outerBackgroundColor === undefined
              ? {}
              : { outerBackgroundColor: colors.outerBackgroundColor }),
            random,
          });
          const newIds = [built.section.id, ...built.children.map((block) => block.id)];
          if (newIds.every((id) => !usedIds.has(id))) {
            for (const id of newIds) {
              usedIds.add(id);
            }
            result.push({
              name: "addSection",
              section: built.section,
              index: documentIndex,
              children: built.children,
            });
            documentIndex += 1;
            dividerCount += 1;
            break;
          }
        }
      }
    }
    result.push({ ...op, index: documentIndex });
    documentIndex += 1;
    previous = op;
  }
  return { ops: result, dividerCount };
}
