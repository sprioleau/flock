import { z } from "zod";

/*
  The words Flock's users say that a general speech recogniser gets wrong.
  Used twice: to bias recognition toward them where the browser supports it
  (voice-recognition.ts), and to tell the agent what the mishearings mean
  when recognition got them wrong anyway (the context line below).
*/
const PRODUCT_AND_EMAIL_TERMS = [
  "Flock",
  "draft",
  "section",
  "hero",
  "header",
  "footer",
  "preheader",
  "subject line",
  "CTA",
  "call to action",
  "brand kit",
  "alt text",
  "ESP",
  "Klaviyo",
  "Mailchimp",
  "MJML",
  "sans serif",
  "full bleed",
  "padding",
  "divider",
];

/*
  Phrases to boost in speech recognition: the vocabulary above plus every
  instant command, capped because browsers limit the list.
*/
export function getVoiceBiasPhrases(): string[] {
  /*
    Product and email words only. Boosting the short command phrases
    ("undo", "ignore that") made Chrome's on-device model loop on them,
    filling the bar with dozens of copies from one "zoom in". Commands are
    common words it already hears well.
  */
  return PRODUCT_AND_EMAIL_TERMS.slice(0, 100);
}

/*
  The drafts on the canvas in reading order, as the browser sees them. The
  chat route only receives the draft being edited, so without this the
  agent believed it was the only one ("there is only one draft on your
  canvas") while the person was looking at three.
*/
export const canvasDraftSchema = z.object({
  documentId: z.string().min(1).max(64),
  name: z.string().max(160),
});
export type CanvasDraft = z.infer<typeof canvasDraftSchema>;
export const canvasDraftsSchema = z.array(canvasDraftSchema).max(40);

export function buildCanvasDraftsContextLine({
  canvasDrafts,
  activeDocumentId,
}: {
  canvasDrafts: CanvasDraft[] | undefined;
  activeDocumentId: string | undefined;
}): string | null {
  if (canvasDrafts === undefined || canvasDrafts.length === 0) {
    return null;
  }
  const lines = canvasDrafts.map((draft, index) => {
    const name = draft.name.replace(/[\r\n"]+/g, " ").trim();
    const isActive = draft.documentId === activeDocumentId;
    return `${index + 1}. "${name}"${isActive ? " (the one you are editing)" : ""}`;
  });
  return [
    `[DRAFTS ON THE CANVAS — auto-attached: ${canvasDrafts.length} in reading order. "The first email", "the second one" and so on count in this order. You edit only the one marked; content from another draft reaches you as markup under SPOKEN REFERENCES.]`,
    ...lines,
  ].join("\n");
}

/*
  One fresh-layer context line for a dictated message. It rides beside the
  document context, never in the cached static prefix.
*/
export const VOICE_INPUT_CONTEXT_LINE = [
  "[VOICE INPUT — auto-attached: the user spoke this message and the browser transcribed it. It has no reliable punctuation or capitals and may contain misheard words. Read it for intent.",
  'Common mishearings: "flak", "flog" or "flop" mean Flock. "see tee a" or "CT a" mean the CTA, the call to action button. "pre header" means the preheader. "brand kid" means the brand kit. "clay vio" means Klaviyo. "won" can mean "one". "sands serif" means sans serif.',
  'If the message restarts or corrects itself ("make it red, no wait, orange"), act only on the final intent.',
  "The user is watching the canvas, not reading chat: reply in one short sentence.",
  'People rarely say "draft": an email, design, frame, version or mockup all mean one of the drafts on the canvas, and a section always means a section of an email.',
  "Act, do not ask. Every draft on the canvas is listed below, and what the user pointed at is resolved to exact blocks, so never ask which draft or which block when those lines answer it. A wrong guess costs one undo; a question costs the user the flow.]",
].join(" ");

/*
  The voice lines of the fresh context layer: the note on reading speech
  (voice mode only), then what the person pointed at, or null when the
  message was typed and named nothing.
*/
export function joinVoiceContextLines({
  inputMode,
  spokenReferencesContextLine,
  canvasDrafts,
  activeDocumentId,
}: {
  inputMode: "typed" | "voice" | undefined;
  spokenReferencesContextLine: string | null;
  canvasDrafts?: CanvasDraft[] | undefined;
  activeDocumentId?: string | undefined;
}): string | null {
  const lines = [
    inputMode === "voice" ? VOICE_INPUT_CONTEXT_LINE : null,
    inputMode === "voice" ? buildCanvasDraftsContextLine({ canvasDrafts, activeDocumentId }) : null,
    spokenReferencesContextLine,
  ].filter((line): line is string => line !== null);
  return lines.length === 0 ? null : lines.join("\n");
}
