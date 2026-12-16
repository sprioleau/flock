import { ROOT_BLOCK_ID, type BlockId } from "../schema/ids";
import type { EmailDocument } from "../store/document";
import { getHasComponents, isInstanceSection } from "./schema";

/*
  When to teach components. Components are not behind a flag: the edit
  grammar and the component verbs reach the model only when the document
  already uses them, or when it has sections repeated enough to be worth
  converting. Every other request is byte-identical to before.

  Two sections repeat when their structure keys match: the same block types
  nested the same way. A tiny section (one text block, a lone divider) is
  everywhere and worth nothing as a component, so a structure needs at least
  MIN_REPEATED_STRUCTURE_BLOCKS blocks, counting the section, to count.
*/
export const MIN_REPEATED_STRUCTURE_BLOCKS = 4;
export const MIN_REPEATED_SECTIONS = 2;

function getStructure(document: EmailDocument, id: BlockId): { key: string; size: number } {
  const block = document[id];
  if (block === undefined) return { key: "?", size: 0 };
  const children = block.childrenIds.map((childId) => getStructure(document, childId));
  return {
    key: children.length === 0 ? block.type : `${block.type}(${children.map((child) => child.key).join(",")})`,
    size: 1 + children.reduce((total, child) => total + child.size, 0),
  };
}

/*
  Ordinary sections grouped by shared structure, in document order; only
  groups of MIN_REPEATED_SECTIONS or more, of sections big enough to count.
*/
export function getRepeatedSectionGroups(document: EmailDocument): BlockId[][] {
  const groups = new Map<string, BlockId[]>();
  for (const sectionId of document[ROOT_BLOCK_ID]?.childrenIds ?? []) {
    if (isInstanceSection(document[sectionId])) continue;
    const structure = getStructure(document, sectionId);
    if (structure.size < MIN_REPEATED_STRUCTURE_BLOCKS) continue;
    groups.set(structure.key, [...(groups.get(structure.key) ?? []), sectionId]);
  }
  return [...groups.values()].filter((group) => group.length >= MIN_REPEATED_SECTIONS);
}

export function getShouldTeachComponents(document: EmailDocument): boolean {
  return getHasComponents(document) || getRepeatedSectionGroups(document).length > 0;
}
