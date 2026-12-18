import { blockToMarkup, toMarkup } from "@flock/markup";
import type { BlockId, EmailDocument } from "@flock/email-sdk";
import {
  MAX_REFERENCE_MARKUP_LENGTH,
  type SpokenReference,
} from "@/lib/voice-references/spoken-references-context";

/*
  Which draft a spoken command edits, and what it needs to see of the others.

  The chat route only ever holds ONE draft: the one the turn is pinned to.
  A spoken command often spans two ("take the image from the first email
  and put it in the second"), so before it is sent the browser:

    1. picks the draft being changed: the one the LAST reference points
       into. People name the source first and the destination last ("move
       THIS to THAT", "copy it over to the second one", "give this one that
       theme"), so the last thing named is where the change lands.
    2. after that draft is active, attaches the markup of every reference
       that sits in another draft, so the agent can copy it across.
*/

export function pickVoiceTurnDocumentId({
  references,
  activeDocumentId,
}: {
  references: SpokenReference[];
  activeDocumentId: string | null;
}): string | null {
  return references.at(-1)?.documentId ?? activeDocumentId;
}

/*
  A whole draft, for "the image from the first email" and "that theme":
  the agent picks out the part it needs. When the draft is too big to send
  whole, its <email …> tag still carries the email-wide look.
*/
function readDraftMarkup(doc: EmailDocument): string {
  const markup = withoutIds(toMarkup(doc, { shouldIndent: true }));
  if (markup.length <= MAX_REFERENCE_MARKUP_LENGTH) {
    return markup;
  }
  const emailTag = markup.split("\n")[0] ?? "";
  return `${emailTag}\n<!-- the rest of this draft is too large to send whole; ask which part to copy -->`;
}

/*
  The ids belong to the other draft, and a duplicated draft shares them, so
  a copy that kept them would collide. The edit script makes new ids for
  blocks written without one.
*/
function withoutIds(markup: string): string {
  return markup.replace(/ id=(?:"[^"]*"|[^\s/>]+)/g, "");
}

function cap(markup: string): string {
  if (markup.length <= MAX_REFERENCE_MARKUP_LENGTH) {
    return markup;
  }
  /*
    A cut subtree would not parse, so an oversized block is described as
    too big rather than sent broken.
  */
  return "<!-- too large to copy in one step; ask the user to copy a smaller part -->";
}

export function attachOtherDraftMarkup({
  references,
  activeDocumentId,
  readStoredDoc,
}: {
  references: SpokenReference[];
  activeDocumentId: string | null;
  /*
    The stored document of a draft on the canvas, or null when no frame
    holds it (lib/editor-store.ts, peekEditorStore).
  */
  readStoredDoc: (documentId: string) => EmailDocument | null;
}): SpokenReference[] {
  /*
    "This image … it … over here": the same thing named twice is sent once.
  */
  const attached = new Set<string>();
  return references.map((reference) => {
    if (reference.documentId === activeDocumentId) {
      return reference;
    }
    const doc = readStoredDoc(reference.documentId);
    if (doc === null) {
      return reference;
    }
    const isDraft = reference.level === "draft" || reference.blockId === undefined;
    const key = isDraft ? reference.documentId : `${reference.documentId}/${reference.blockId}`;
    if (attached.has(key) || attached.has(reference.documentId)) {
      return reference;
    }
    attached.add(key);
    if (isDraft) {
      return { ...reference, markup: readDraftMarkup(doc) };
    }
    if (doc[reference.blockId as BlockId] === undefined) {
      return reference;
    }
    return { ...reference, markup: cap(withoutIds(blockToMarkup(doc, reference.blockId as BlockId))) };
  });
}
