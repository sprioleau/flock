import type { AddSectionOperation, Operation } from "../operations/ops";
import { resolveBlockStyles } from "../render/styles";
import type { Block, SectionBlock } from "../schema/blocks";
import { DEFAULT_GLOBAL_STYLES, type GlobalStyles } from "../schema/globals";
import { getSectionFillColor } from "./divider-section";

/*
  VERTICAL RHYTHM AROUND DIVIDERS. Owner, batch 04 (Fellow): "big padding
  above a heading but the next divider sits much closer to the paragraph
  above it; spacing is inconsistent". A separating hairline was appended to
  the end of its section, one leaf gap under the copy, so it sat 32px under
  the paragraph and 72px over the next heading (the section's closing inset
  plus the next section's opening inset).

  The rule: the gap above a divider matches the gap below it, and the gap
  below a divider is the next section's own opening inset, the same space
  every heading gets above it. Spacing comes from the theme's tokens
  (section insets and the leaf gap, all derived from baseSpacing), so the
  rule holds for every brand without a per-brand number.

  1. A hairline that closes a section: the section gives up its closing
     inset and the hairline gives up its own leaf gap, so below it there is
     only the next section's opening inset; the hairline's top padding is
     set so the copy above sits that far away too.
  2. A hairline that opens a section (a footer's top rule): the section
     gives up its opening inset and the hairline takes the gap the section
     above leaves under its last line, then leaves the same gap below.
  3. A shaped divider (its own zero-padding section): the smaller of the
     two gaps it sits between grows to match the larger, so a wave sits as
     far from the copy above as from the heading below.

  A seam whose two sections are on different fills is left alone for
  hairlines: a rule there is drawn on a band's edge, not across a ground.
*/

type AddSectionOp = AddSectionOperation;

function getBaseSpacing(globals: GlobalStyles | undefined): number {
  return globals?.baseSpacing ?? DEFAULT_GLOBAL_STYLES.baseSpacing;
}

function readPadding(
  globals: GlobalStyles | undefined,
  block: Block,
): { paddingTop: number; paddingBottom: number } | undefined {
  const styles = resolveBlockStyles(globals, block) as Partial<{ paddingTop: number; paddingBottom: number }>;
  return styles.paddingTop === undefined || styles.paddingBottom === undefined
    ? undefined
    : { paddingTop: styles.paddingTop, paddingBottom: styles.paddingBottom };
}

/*
  The space a block leaves under its last line: a leaf's bottom padding, a
  row's tallest closing gap across its columns, a spacer's height.
*/
function readTrailingGap({
  globals,
  blockId,
  byId,
}: {
  globals: GlobalStyles | undefined;
  blockId: string;
  byId: ReadonlyMap<string, Block>;
}): number {
  const block = byId.get(blockId);
  if (block === undefined) {
    return 0;
  }
  if (block.type === "spacer") {
    return block.properties.height;
  }
  if (block.type === "row" || block.type === "column") {
    const own = readPadding(globals, block)?.paddingBottom ?? 0;
    const childIds = block.childrenIds as string[];
    if (block.type === "row") {
      return own + Math.max(0, ...childIds.map((id) => readTrailingGap({ globals, blockId: id, byId })));
    }
    const lastId = childIds[childIds.length - 1];
    return own + (lastId === undefined ? 0 : readTrailingGap({ globals, blockId: lastId, byId }));
  }
  return readPadding(globals, block)?.paddingBottom ?? 0;
}

function indexChildren(op: AddSectionOp): Map<string, Block> {
  return new Map((op.children ?? []).map((block) => [block.id as string, block as Block]));
}

function getSectionPadding(globals: GlobalStyles | undefined, section: SectionBlock) {
  return readPadding(globals, section) ?? { paddingTop: 0, paddingBottom: 0 };
}

function getIsShapedDividerOp(op: AddSectionOp): boolean {
  const childIds = op.section.childrenIds as string[];
  if (childIds.length !== 1) {
    return false;
  }
  const child = (op.children ?? []).find((block) => block.id === childIds[0]);
  return child !== undefined && child.type === "image" && child.properties.divider !== undefined;
}

function getEdgeDividerId(op: AddSectionOp, edge: "start" | "end"): string | undefined {
  const childIds = op.section.childrenIds as string[];
  if (childIds.length < 2) {
    return undefined;
  }
  const id = edge === "start" ? childIds[0] : childIds[childIds.length - 1];
  const block = (op.children ?? []).find((candidate) => candidate.id === id);
  return block?.type === "divider" ? (id as string) : undefined;
}

function setSectionPadding(op: AddSectionOp, padding: Partial<Record<"paddingTop" | "paddingBottom", number>>): AddSectionOp {
  return { ...op, section: { ...op.section, properties: { ...op.section.properties, ...padding } } };
}

function setBlockPadding({
  op,
  blockId,
  padding,
}: {
  op: AddSectionOp;
  blockId: string;
  padding: Partial<Record<"paddingTop" | "paddingBottom", number>>;
}): AddSectionOp {
  return {
    ...op,
    children: (op.children ?? []).map((block) =>
      block.id === blockId ? ({ ...block, properties: { ...block.properties, ...padding } } as Block) : block,
    ) as AddSectionOp["children"],
  };
}

function getIsSameFill({
  globals,
  first,
  second,
}: {
  globals: GlobalStyles | undefined;
  first: AddSectionOp;
  second: AddSectionOp;
}): boolean {
  return (
    getSectionFillColor({ globals, section: first.section }) === getSectionFillColor({ globals, section: second.section })
  );
}

/*
  The gap between the last line of a section and its bottom edge.
*/
function readClosingGap(globals: GlobalStyles | undefined, op: AddSectionOp): number {
  const childIds = op.section.childrenIds as string[];
  const lastId = childIds[childIds.length - 1];
  const trailing = lastId === undefined ? 0 : readTrailingGap({ globals, blockId: lastId, byId: indexChildren(op) });
  return trailing + getSectionPadding(globals, op.section).paddingBottom;
}

export function balanceDividerSpacing({
  ops,
  globals,
}: {
  ops: readonly Operation[];
  globals: GlobalStyles | undefined;
}): Operation[] {
  const result = [...ops];
  const sectionPositions = result.flatMap((op, index) => (op.name === "addSection" ? [index] : []));
  const sectionAt = (position: number): AddSectionOp | undefined => {
    const index = sectionPositions[position];
    const op = index === undefined ? undefined : result[index];
    return op?.name === "addSection" ? op : undefined;
  };
  const replaceAt = (position: number, op: AddSectionOp) => {
    result[sectionPositions[position]!] = op;
  };

  sectionPositions.forEach((_index, position) => {
    const current = sectionAt(position)!;
    const previous = sectionAt(position - 1);
    const next = sectionAt(position + 1);
    if (getIsShapedDividerOp(current)) {
      if (previous === undefined || next === undefined || getIsShapedDividerOp(previous) || getIsShapedDividerOp(next)) {
        return;
      }
      const above = readClosingGap(globals, previous);
      const below = getSectionPadding(globals, next.section).paddingTop;
      if (above < below) {
        replaceAt(
          position - 1,
          setSectionPadding(previous, {
            paddingBottom: getSectionPadding(globals, previous.section).paddingBottom + (below - above),
          }),
        );
      } else if (below < above) {
        replaceAt(position + 1, setSectionPadding(next, { paddingTop: above }));
      }
      return;
    }

    let balanced = current;
    const closingDividerId = getEdgeDividerId(balanced, "end");
    if (closingDividerId !== undefined && next !== undefined && !getIsShapedDividerOp(next) && getIsSameFill({ globals, first: balanced, second: next })) {
      const childIds = balanced.section.childrenIds as string[];
      const lineAboveId = childIds[childIds.length - 2]!;
      const lineAboveGap = readTrailingGap({ globals, blockId: lineAboveId, byId: indexChildren(balanced) });
      const below = getSectionPadding(globals, next.section).paddingTop;
      balanced = setSectionPadding(balanced, { paddingBottom: 0 });
      balanced = setBlockPadding({
        op: balanced,
        blockId: closingDividerId,
        padding: { paddingTop: Math.max(0, below - lineAboveGap), paddingBottom: Math.max(0, lineAboveGap - below) },
      });
    }
    const openingDividerId = getEdgeDividerId(balanced, "start");
    if (
      openingDividerId !== undefined &&
      previous !== undefined &&
      !getIsShapedDividerOp(previous) &&
      getIsSameFill({ globals, first: balanced, second: previous })
    ) {
      /*
        The section above may already have been balanced in this pass, so
        its closing gap is read from the result.
      */
      const above = readClosingGap(globals, sectionAt(position - 1)!);
      const gap = Math.max(above, getBaseSpacing(globals));
      balanced = setSectionPadding(balanced, { paddingTop: 0 });
      balanced = setBlockPadding({
        op: balanced,
        blockId: openingDividerId,
        padding: { paddingTop: gap - above, paddingBottom: gap },
      });
    }
    if (balanced !== current) {
      replaceAt(position, balanced);
    }
  });
  return result;
}
