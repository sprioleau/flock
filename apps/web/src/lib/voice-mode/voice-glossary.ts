import { getInstantCommandPhrases } from "./instant-commands";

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
  return [...PRODUCT_AND_EMAIL_TERMS, ...getInstantCommandPhrases()].slice(0, 100);
}

/*
  One fresh-layer context line for a dictated message. It rides beside the
  document context, never in the cached static prefix.
*/
export const VOICE_INPUT_CONTEXT_LINE = [
  "[VOICE INPUT — auto-attached: the user spoke this message and the browser transcribed it. It has no reliable punctuation or capitals and may contain misheard words. Read it for intent.",
  'Common mishearings: "flak", "flog" or "flop" mean Flock. "see tee a" or "CT a" mean the CTA, the call to action button. "pre header" means the preheader. "brand kid" means the brand kit. "clay vio" means Klaviyo. "won" can mean "one". "sands serif" means sans serif.',
  'If the message restarts or corrects itself ("make it red, no wait, orange"), act only on the final intent.',
  "The user is watching the canvas, not reading chat: reply in one short sentence.]",
].join(" ");

/*
  The voice lines of the fresh context layer: the note on reading speech
  (voice mode only), then what the person pointed at, or null when the
  message was typed and named nothing.
*/
export function joinVoiceContextLines({
  inputMode,
  spokenReferencesContextLine,
}: {
  inputMode: "typed" | "voice" | undefined;
  spokenReferencesContextLine: string | null;
}): string | null {
  const lines = [
    inputMode === "voice" ? VOICE_INPUT_CONTEXT_LINE : null,
    spokenReferencesContextLine,
  ].filter((line): line is string => line !== null);
  return lines.length === 0 ? null : lines.join("\n");
}
