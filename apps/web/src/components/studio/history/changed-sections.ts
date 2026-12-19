import { inflate, type EmailDocument } from "@flock/email-sdk";

export interface ChangedSections {
  /*
    Sections of each side that differ from the other: edited ones are in
    both, added ones only in `after`, removed ones only in `before`.
  */
  before: string[];
  after: string[];
  /*
    The email's own settings changed, so every section looks different.
  */
  isWholeEmail: boolean;
}

function readSections(doc: EmailDocument): { ids: string[]; content: Map<string, string>; settings: string } {
  const tree = inflate(doc);
  return {
    ids: tree.children.map((child) => child.block.id),
    content: new Map(tree.children.map((child) => [child.block.id, JSON.stringify(child)])),
    settings: JSON.stringify(tree.block.properties),
  };
}

/*
  What a turn changed, by section. When sections only moved, the ones that
  no longer sit in the same order count.
*/
export function findChangedSections({ before, after }: { before: EmailDocument; after: EmailDocument }): ChangedSections {
  const first = readSections(before);
  const second = readSections(after);
  if (first.settings !== second.settings) {
    return { before: first.ids, after: second.ids, isWholeEmail: true };
  }
  const changedBefore = first.ids.filter((id) => first.content.get(id) !== second.content.get(id));
  const changedAfter = second.ids.filter((id) => first.content.get(id) !== second.content.get(id));
  if (changedBefore.length > 0 || changedAfter.length > 0) {
    return { before: changedBefore, after: changedAfter, isWholeEmail: false };
  }
  return {
    before: first.ids.filter((id, index) => second.ids[index] !== id),
    after: second.ids.filter((id, index) => first.ids[index] !== id),
    isWholeEmail: false,
  };
}
