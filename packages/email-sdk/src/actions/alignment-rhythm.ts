import type { Operation } from "../operations/ops";
import type { Block, TextBlock } from "../schema/blocks";
import type { GlobalStyles } from "../schema/globals";

/*
  ALIGNMENT RHYTHM. Owner, calibration round 2: "alignment zigzag (left hero,
  centered text, right image)". A reader scans each band from where it
  starts: a picture beside text starts on the picture's side, a grid of
  pictures and centred type on the middle, left-aligned type on the left.
  Three bands in a row that start on three different sides make the eye
  swing across the email and back.

  This pass reads that sequence off one draft's addSection ops and repairs
  each swing with the smallest change that removes it: mirror a picture
  beside text to the other side (the columns swap, nothing else moves) or,
  failing that, set a centred band of type on the left with its buttons.
  Header and footer frame the email and are left out, as are full-width
  pictures, rules and spacers, which sit on no side.

  Pure and deterministic: same ops, same result.
*/

export type BandSide = "left" | "center" | "right";

type AddSectionOp = Extract<Operation, { name: "addSection" }>;

const MAX_REPAIRS = 8;

function isContentImage(block: Block): boolean {
  return block.type === "image" && block.properties.divider === undefined && block.properties.role !== "logo";
}

function isTextLike(block: Block): boolean {
  return block.type === "text" || block.type === "button" || block.type === "link";
}

function textBlockSide(block: TextBlock, globals: GlobalStyles | undefined): BandSide {
  const first = block.properties.text.content?.[0] as
    | { type?: string; attrs?: { level?: number; textAlign?: string } }
    | undefined;
  const nodeAlign = first?.attrs?.textAlign;
  const level = first?.type === "heading" ? first.attrs?.level : undefined;
  const globalAlign =
    level === 1
      ? globals?.heading1TextAlign
      : level === 2
        ? globals?.heading2TextAlign
        : level === 3
          ? globals?.heading3TextAlign
          : globals?.paragraphTextAlign;
  const align = nodeAlign ?? block.properties.textAlign ?? globalAlign ?? "left";
  if (align === "center") return "center";
  if (align === "right") return "right";
  return "left";
}

/*
  The sides one section's bands start on, top to bottom.
*/
export function readSectionSides(op: AddSectionOp, globals: GlobalStyles | undefined): BandSide[] {
  const byId = new Map((op.children ?? []).map((block) => [block.id, block]));
  const sides: BandSide[] = [];
  for (const childId of op.section.childrenIds) {
    const child = byId.get(childId);
    if (child === undefined) continue;
    if (child.type === "row") {
      const columns = child.childrenIds.map((id) => byId.get(id)).filter((block) => block !== undefined);
      const contents = columns.map((column) =>
        column.childrenIds.map((id) => byId.get(id)).filter((block) => block !== undefined),
      );
      const withImage = contents.map((blocks) => blocks.some(isContentImage));
      const withText = contents.map((blocks) => blocks.some(isTextLike));
      const imageCount = withImage.filter(Boolean).length;
      if (imageCount >= 2) sides.push("center");
      else if (imageCount === 1 && withText.some(Boolean)) sides.push(withImage[0] === true ? "left" : "right");
      continue;
    }
    if (child.type === "text") sides.push(textBlockSide(child, globals));
  }
  return sides;
}

function collapse(sides: readonly BandSide[]): BandSide[] {
  return sides.filter((side, index) => index === 0 || sides[index - 1] !== side);
}

/*
  How many runs of three adjacent bands sit on three different sides.
*/
export function countAlignmentZigzags(sides: readonly BandSide[]): number {
  const collapsed = collapse(sides);
  let count = 0;
  for (let index = 0; index + 2 < collapsed.length; index += 1) {
    if (new Set(collapsed.slice(index, index + 3)).size === 3) count += 1;
  }
  return count;
}

function getBodySectionIndexes(ops: readonly Operation[]): number[] {
  const indexes = ops.flatMap((op, index) => (op.name === "addSection" ? [index] : []));
  return indexes.slice(1, -1);
}

function readDraftSides(ops: readonly Operation[], globals: GlobalStyles | undefined): BandSide[] {
  return getBodySectionIndexes(ops).flatMap((index) => readSectionSides(ops[index] as AddSectionOp, globals));
}

/*
  The section with every picture-beside-text row mirrored.
*/
function mirrorSection(op: AddSectionOp): AddSectionOp | null {
  const byId = new Map((op.children ?? []).map((block) => [block.id, block]));
  let hasMirrored = false;
  const children = (op.children ?? []).map((block) => {
    if (block.type !== "row" || block.childrenIds.length !== 2) return block;
    const imageColumns = block.childrenIds.filter((id) => {
      const column = byId.get(id);
      return column !== undefined && column.childrenIds.some((leafId) => {
        const leaf = byId.get(leafId);
        return leaf !== undefined && isContentImage(leaf);
      });
    });
    if (imageColumns.length !== 1) return block;
    hasMirrored = true;
    return { ...block, childrenIds: [...block.childrenIds].reverse() };
  });
  return hasMirrored ? { ...op, children } : null;
}

/*
  The section with its centred type, buttons and links set on the left, or
  null when it has no centred full-width type to move.
*/
function leftAlignSection(op: AddSectionOp, globals: GlobalStyles | undefined): AddSectionOp | null {
  const directIds = new Set(op.section.childrenIds);
  const children = op.children ?? [];
  const hasCentredType = children.some(
    (block) => directIds.has(block.id) && block.type === "text" && textBlockSide(block, globals) === "center",
  );
  if (!hasCentredType) return null;
  return {
    ...op,
    children: children.map((block): Block => {
      if (!directIds.has(block.id)) return block;
      if (block.type === "text") {
        return {
          ...block,
          properties: {
            ...block.properties,
            textAlign: "left",
            text: {
              ...block.properties.text,
              content: block.properties.text.content?.map((node) =>
                "attrs" in node && node.attrs !== undefined && "textAlign" in node.attrs
                  ? ({ ...node, attrs: { ...node.attrs, textAlign: "left" } } as typeof node)
                  : node,
              ),
            },
          },
        };
      }
      if (block.type === "button" || block.type === "link") {
        return { ...block, properties: { ...block.properties, align: "left" } } as Block;
      }
      return block;
    }),
  };
}

/*
  One draft's ops with every alignment zigzag repaired that a mirror or a
  left alignment can repair. Each round applies the single change that
  removes the most zigzags, mirrors first.
*/
export function balanceAlignment({
  ops,
  globals,
}: {
  ops: readonly Operation[];
  globals: GlobalStyles | undefined;
}): Operation[] {
  let current = [...ops];
  for (let round = 0; round < MAX_REPAIRS; round += 1) {
    const zigzags = countAlignmentZigzags(readDraftSides(current, globals));
    if (zigzags === 0) break;
    let best: { ops: Operation[]; zigzags: number } | null = null;
    for (const strategy of ["mirror", "left"] as const) {
      for (const index of getBodySectionIndexes(current)) {
        const op = current[index] as AddSectionOp;
        const changed = strategy === "mirror" ? mirrorSection(op) : leftAlignSection(op, globals);
        if (changed === null) continue;
        const candidate = current.map((existing, existingIndex) => (existingIndex === index ? changed : existing));
        const candidateZigzags = countAlignmentZigzags(readDraftSides(candidate, globals));
        if (candidateZigzags < (best?.zigzags ?? zigzags)) {
          best = { ops: candidate, zigzags: candidateZigzags };
        }
      }
    }
    if (best === null) break;
    current = best.ops;
  }
  return current;
}
