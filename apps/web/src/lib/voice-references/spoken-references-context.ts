import { z } from "zod";

/*
  What the composer sends with a message about the references in it, and
  the system-prompt line the server builds from that. The resolving happens
  in the browser (it needs the pointer and the viewport); the model only
  ever sees settled ids, so it never has to guess at coordinates.
*/

export const MAX_SPOKEN_REFERENCES = 20;
/*
  A section of a dozen blocks fits comfortably; a whole email does not and
  is not wanted (a draft reference carries only its <email> tag).
*/
export const MAX_REFERENCE_MARKUP_LENGTH = 6000;

export const spokenReferenceSchema = z.object({
  /*
    The words as spoken: "this section", "the third one".
  */
  phrase: z.string().min(1).max(120),
  documentId: z.string().min(1).max(64),
  blockId: z.string().min(1).max(64).optional(),
  level: z.enum(["draft", "section", "block"]),
  /*
    Display words from the canvas, for the model to echo back naturally.
  */
  label: z.string().max(40),
  title: z.string().max(160),
  draftName: z.string().max(160),
  /*
    True when the person did not confirm it and the pointer was only near.
  */
  isGuess: z.boolean().optional(),
  /*
    For a target in ANOTHER draft than the one being edited: its markup, so
    the agent can copy it across. A block or section gives its subtree; a
    whole draft gives its <email> tag, which carries the draft's look.
    The server only ever holds the edited draft, so this is the one way the
    agent can see what is in the other.
  */
  markup: z.string().max(MAX_REFERENCE_MARKUP_LENGTH).optional(),
});

export type SpokenReference = z.infer<typeof spokenReferenceSchema>;

export const spokenReferencesSchema = z.array(spokenReferenceSchema).max(MAX_SPOKEN_REFERENCES);

function indent(markup: string): string {
  return markup
    .split("\n")
    .map((line) => `    ${line}`)
    .join("\n");
}

function clean(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/"/g, "'").trim();
}

/*
  One line per reference, saying whether it is in the draft being edited
  (where block ids can be targeted directly) or in another draft.
*/
export function buildSpokenReferencesContextLine({
  references,
  activeDocumentId,
}: {
  references: SpokenReference[] | undefined;
  activeDocumentId: string | undefined;
}): string | null {
  if (references === undefined || references.length === 0) {
    return null;
  }
  const lines = references.map((reference) => {
    const isActive = activeDocumentId !== undefined && reference.documentId === activeDocumentId;
    const where = isActive ? "in the draft you are editing" : `in another draft, "${clean(reference.draftName)}"`;
    const thing =
      reference.level === "draft"
        ? `the whole draft "${clean(reference.draftName)}"${isActive ? " (the one you are editing)" : ""}`
        : `${clean(reference.label).toLowerCase()} ${reference.blockId} "${clean(reference.title)}" ${where}`;
    const line = `- "${clean(reference.phrase)}" means ${thing}${reference.isGuess === true ? " (best guess from the pointer)" : ""}`;
    if (isActive || reference.markup === undefined) {
      return line;
    }
    /*
      The other draft's content, as markup the edit script accepts. Its ids
      belong to that draft, so a copy is written without them.
    */
    const howToUse =
      reference.level === "draft"
        ? "That whole draft without ids: copy any part of it into the draft you are editing with insert or replace, or bring its look over with a theme line"
        : "Its markup without ids, ready to copy into the draft you are editing with insert or replace (side by side means a <row> of two <column>s)";
    return `${line}\n  ${howToUse}:\n${indent(reference.markup)}`;
  });
  return [
    "[SPOKEN REFERENCES — auto-attached: while dictating, the user pointed at or described these on the canvas. Resolve the matching words in their message to exactly these targets instead of the selected block.]",
    ...lines,
  ].join("\n");
}
