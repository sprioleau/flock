import type { Block, EmailDocument } from "@flock/email-sdk";
import type { KeptReason } from "./reading";

/*
  The plain-words account of a picture import: which words can be edited and
  which parts stayed pictures, with the reason and a way to change it.
*/

export interface KeptPart {
  /*
    The image block's id, which is also how the editor finds the part.
  */
  id: string;
  title: string;
  words: string;
  reason: KeptReason;
  why: string;
  /*
    Its words are layers: they tilt and can still be changed.
  */
  isLayered: boolean;
  src: string;
  image: Block;
  /*
    The same words as level, editable blocks, first one on top. Empty when
    the words are not known.
  */
  live: Block[];
}

export interface PictureImportResult {
  document: EmailDocument;
  parts: KeptPart[];
  /*
    False when nothing could be read and every part is a picture.
  */
  isRead: boolean;
  liveWords: number;
  sourceHtml: string;
}

const REASON_COPY: Record<KeptReason, string> = {
  tilted: "The words are tilted. Editable email text has to sit level, so this part stayed a picture.",
  overlapping: "Something overlaps the words. Email can't stack one thing on another, so this part stayed a picture.",
  lettering: "The words are drawn in a special style no email font matches, so this part stayed a picture.",
  "on-photo": "The words are part of a photo, so they stayed in the picture.",
  unread: "We couldn't read the words here, so this part stayed a picture.",
};

export const LAYERED_COPY = "The words are tilted, so this part came in as layers. Select it in your draft and choose Edit layers to change the words, colors or tilt.";

export function describeReason(reason: KeptReason): string {
  return REASON_COPY[reason];
}

export function countWords(text: string): number {
  return text.replace(/\*\*/g, "").split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

function replaceBlock({ doc, from, to }: { doc: EmailDocument; from: Block[]; to: Block[] }): EmailDocument {
  const [oldTop] = from;
  const [newTop] = to;
  const current = oldTop === undefined ? undefined : doc[oldTop.id];
  if (oldTop === undefined || newTop === undefined || current === undefined) {
    return doc;
  }
  const parent = doc[current.parentId as string];
  if (parent === undefined) {
    return doc;
  }
  const next: Record<string, Block> = { ...doc };
  for (const block of from) {
    delete next[block.id];
  }
  for (const block of to) {
    next[block.id] = block;
  }
  next[parent.id] = { ...parent, childrenIds: parent.childrenIds.map((id) => (id === oldTop.id ? newTop.id : id)) } as Block;
  return next as EmailDocument;
}

export function getIsPartLive({ doc, part }: { doc: EmailDocument; part: KeptPart }): boolean {
  return doc[part.id] === undefined;
}

/*
  Turn one part into editable text, or back into its picture.
*/
export function setPartLive({ doc, part, isLive }: { doc: EmailDocument; part: KeptPart; isLive: boolean }): EmailDocument {
  if (part.live.length === 0 || getIsPartLive({ doc, part }) === isLive) {
    return doc;
  }
  return isLive ? replaceBlock({ doc, from: [part.image], to: part.live }) : replaceBlock({ doc, from: part.live, to: [part.image] });
}

export interface PictureImportSummary {
  liveWords: number;
  allWords: number;
  pictureCount: number;
  /*
    Pictures whose words can still be changed in the layer editor.
  */
  layeredCount: number;
}

export function summarizeParts({ result, doc }: { result: PictureImportResult; doc: EmailDocument }): PictureImportSummary {
  let liveWords = result.liveWords;
  let allWords = result.liveWords;
  let pictureCount = 0;
  let layeredCount = 0;
  for (const part of result.parts) {
    const words = countWords(part.words);
    allWords += words;
    if (getIsPartLive({ doc, part })) {
      liveWords += words;
    } else if (part.isLayered) {
      liveWords += words;
      layeredCount += 1;
    } else {
      pictureCount += 1;
    }
  }
  return { liveWords, allWords, pictureCount, layeredCount };
}

const MAX_WARNING_LENGTH = 900;

/*
  The report as the import record keeps it, so the draft and the agent both
  know later which parts are pictures and why.
*/
export function toImportWarnings({ result, doc }: { result: PictureImportResult; doc: EmailDocument }): { code: string; detail: string }[] {
  return result.parts
    .filter((part) => !getIsPartLive({ doc, part }))
    .map((part) => ({ code: part.isLayered ? "picture-layers" : `picture-${part.reason}`, detail: `${part.title}: ${part.why}`.slice(0, MAX_WARNING_LENGTH) }));
}
