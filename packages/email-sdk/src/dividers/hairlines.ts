import type { AddSectionOperation, Operation } from "../operations/ops";
import type { SectionBlock } from "../schema/blocks";
import { ROOT_BLOCK_ID } from "../schema/ids";
import type { EmailDocument } from "../store/document";
import { getIsDividerSection, getTopLevelSections } from "./divider-section";

/*
  A shaped divider (slant, curve, wave, zigzag) only reads as an edge when
  the two colors meet on it. A plain hairline (a divider block) right above
  or below it draws a second, straight edge across the shape and cancels the
  effect, so no hairline may touch one: the closing hairline of the section
  above and the opening hairline of the section below (a footer's top rule,
  a "separate sections" rule) are dropped, and a section left with nothing
  but hairlines goes with them.

  Two entry points share the rule: composition (the ops of a draft being
  built) and render (a safety net for a document edited by hand or by the
  agent, which can put a shaped divider next to a hairline at any time).
*/

type Edge = "start" | "end";

/*
  The ops of one section with its leading or trailing hairline blocks
  removed, or null when nothing is left of the section.
*/
export function dropEdgeHairlinesFromOp({
  op,
  edge,
}: {
  op: AddSectionOperation;
  edge: Edge;
}): AddSectionOperation | null {
  const typeById = new Map((op.children ?? []).map((block) => [block.id as string, block.type]));
  const childIds = [...op.section.childrenIds] as string[];
  const dropped = new Set<string>();
  while (childIds.length > 0) {
    const id = edge === "start" ? childIds[0]! : childIds[childIds.length - 1]!;
    if (typeById.get(id) !== "divider") {
      break;
    }
    dropped.add(id);
    if (edge === "start") {
      childIds.shift();
    } else {
      childIds.pop();
    }
  }
  if (dropped.size === 0) {
    return op;
  }
  if (childIds.length === 0) {
    return null;
  }
  return {
    ...op,
    section: { ...op.section, childrenIds: childIds as SectionBlock["childrenIds"] },
    children: (op.children ?? []).filter((block) => !dropped.has(block.id)),
  };
}

/*
  The same rule over a finished document. Returns the document it was given
  when no hairline touches a shaped divider.
*/
export function suppressHairlinesAtShapedDividers(doc: EmailDocument): EmailDocument {
  const root = doc[ROOT_BLOCK_ID];
  if (root === undefined || root.type !== "root") {
    return doc;
  }
  const sections = getTopLevelSections(doc);
  const droppedBlockIds = new Set<string>();
  const trimmedChildren = new Map<string, string[]>();
  const droppedSectionIds = new Set<string>();

  function trim({ section, edge }: { section: SectionBlock | undefined; edge: Edge }) {
    if (section === undefined || getIsDividerSection(doc, section)) {
      return;
    }
    const ids = [...(trimmedChildren.get(section.id) ?? section.childrenIds)] as string[];
    let hasChanged = false;
    while (ids.length > 0) {
      const id = edge === "start" ? ids[0]! : ids[ids.length - 1]!;
      if (doc[id]?.type !== "divider") {
        break;
      }
      droppedBlockIds.add(id);
      hasChanged = true;
      if (edge === "start") {
        ids.shift();
      } else {
        ids.pop();
      }
    }
    if (!hasChanged) {
      return;
    }
    trimmedChildren.set(section.id, ids);
    if (ids.length === 0) {
      droppedSectionIds.add(section.id);
    }
  }

  sections.forEach((section, index) => {
    if (getIsDividerSection(doc, section)) {
      trim({ section: sections[index - 1], edge: "end" });
      trim({ section: sections[index + 1], edge: "start" });
    }
  });
  if (droppedBlockIds.size === 0) {
    return doc;
  }
  const next: EmailDocument = { ...doc };
  for (const id of droppedBlockIds) {
    delete next[id];
  }
  for (const [sectionId, ids] of trimmedChildren) {
    const section = next[sectionId];
    if (section !== undefined && section.type === "section") {
      next[sectionId] = { ...section, childrenIds: ids as SectionBlock["childrenIds"] };
    }
  }
  for (const sectionId of droppedSectionIds) {
    delete next[sectionId];
  }
  next[ROOT_BLOCK_ID] = {
    ...root,
    childrenIds: root.childrenIds.filter((id) => !droppedSectionIds.has(id)),
  } as typeof root;
  return next;
}

/*
  Whether a section's first or last top-level child is a hairline.
*/
function getHasEdgeHairline({ op, edge }: { op: AddSectionOperation; edge: Edge }): boolean {
  const childIds = op.section.childrenIds as string[];
  const id = edge === "start" ? childIds[0] : childIds[childIds.length - 1];
  return id !== undefined && (op.children ?? []).some((block) => block.id === id && block.type === "divider");
}

/*
  Two plain rules never stack. A section that ends on a hairline right
  above a section that opens on one (a closing call to action set off by
  "separate sections" above a footer's own top rule) gives up its closing
  rule: the one below already marks the seam, and the pair only read as a
  double line around a blank band. Every addSection index is renumbered to
  the reading order when a section goes.
*/
export function dropStackedHairlinesFromOps(ops: readonly Operation[]): Operation[] {
  const result: (Operation | null)[] = [...ops];
  let previousIndex = -1;
  result.forEach((op, index) => {
    if (op === null || op.name !== "addSection") {
      return;
    }
    const previous = previousIndex === -1 ? null : result[previousIndex];
    if (
      previous !== null &&
      previous !== undefined &&
      previous.name === "addSection" &&
      getHasEdgeHairline({ op: previous, edge: "end" }) &&
      getHasEdgeHairline({ op, edge: "start" })
    ) {
      result[previousIndex] = dropEdgeHairlinesFromOp({ op: previous, edge: "end" });
    }
    previousIndex = index;
  });
  if (result.every((op, index) => op === ops[index])) {
    return [...ops];
  }
  let documentIndex = 0;
  return result.flatMap((op): Operation[] => {
    if (op === null) {
      return [];
    }
    if (op.name !== "addSection") {
      return [op];
    }
    const renumbered = { ...op, index: documentIndex };
    documentIndex += 1;
    return [renumbered];
  });
}
