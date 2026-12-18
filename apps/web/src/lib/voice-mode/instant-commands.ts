/*
  Instant commands: the handful of spoken phrases that never need a model.
  "Undo", "zoom out" or "light mode" map straight to an action the app
  already has, so they run in the same frame the transcript settles instead
  of waiting on a network round trip.

  The matcher is deliberately strict. After normalising (case, punctuation,
  filler words at either end) the WHOLE utterance has to be one of the known
  phrases. "Undo" matches; "undo the colour change on the hero" does not and
  goes to the agent, which can work out what that means. A wrong instant
  match would act on the canvas with no model in the loop to notice, so a
  miss is always the safer failure.
*/

export type InstantCommandId =
  | "undo"
  | "redo"
  | "openChat"
  | "closeChat"
  | "lightMode"
  | "darkMode"
  | "zoomIn"
  | "zoomOut"
  | "zoomToFit"
  | "showMobile"
  | "showDesktop"
  | "discard";

/*
  What each command is called in the voice bar once it has run.
*/
export const INSTANT_COMMAND_LABELS: Record<InstantCommandId, string> = {
  undo: "Undone",
  redo: "Redone",
  openChat: "Chat opened",
  closeChat: "Chat closed",
  lightMode: "Light mode",
  darkMode: "Dark mode",
  zoomIn: "Zoomed in",
  zoomOut: "Zoomed out",
  zoomToFit: "Fit to view",
  showMobile: "Mobile view",
  showDesktop: "Desktop view",
  discard: "Never mind",
};

const INSTANT_COMMAND_PHRASES: Record<InstantCommandId, readonly string[]> = {
  undo: ["undo", "undo that", "undo it", "undo the last one", "undo the last change", "take that back", "revert that"],
  redo: ["redo", "redo that", "redo it"],
  openChat: ["open chat", "open the chat", "show chat", "show the chat", "open the chat panel"],
  closeChat: ["close chat", "close the chat", "hide chat", "hide the chat", "collapse the chat", "close the chat panel"],
  /*
    "Theme" is left out on purpose: "use the dark theme" is about the email,
    not the app, and belongs to the agent.
  */
  lightMode: ["light mode", "switch to light mode", "go to light mode", "turn on light mode", "use light mode"],
  darkMode: ["dark mode", "switch to dark mode", "go to dark mode", "turn on dark mode", "use dark mode"],
  zoomIn: ["zoom in", "zoom in a bit", "zoom in a little"],
  zoomOut: ["zoom out", "zoom out a bit", "zoom out a little"],
  zoomToFit: ["zoom to fit", "fit to view", "fit to screen", "fit everything", "show everything"],
  showMobile: [
    "mobile view",
    "show mobile",
    "show me mobile",
    "switch to mobile",
    "show this on mobile",
    "show me this on mobile",
    "preview on mobile",
  ],
  showDesktop: ["desktop view", "show desktop", "switch to desktop", "back to desktop", "go back to desktop"],
  discard: ["never mind", "nevermind", "forget it", "scratch that", "ignore that"],
};

const PHRASE_TO_COMMAND: ReadonlyMap<string, InstantCommandId> = new Map(
  (Object.entries(INSTANT_COMMAND_PHRASES) as [InstantCommandId, readonly string[]][]).flatMap(
    ([commandId, phrases]) => phrases.map((phrase) => [phrase, commandId] as const),
  ),
);

/*
  Words people wrap a command in without changing it. Stripped only from the
  two ends, one at a time, so they can never be removed from the middle of a
  real request.
*/
const LEADING_FILLERS = [
  "um",
  "uh",
  "er",
  "okay",
  "ok",
  "so",
  "hey",
  "hey flock",
  "flock",
  "please",
  "just",
  "now",
  "can you",
  "could you",
  "would you",
];
const TRAILING_FILLERS = ["please", "now", "for me", "thanks", "thank you"];

/*
  Lowercase, drop punctuation, collapse whitespace. Apostrophes are removed
  rather than spaced, so "don't" stays one word.
*/
export function normalizeUtterance(utterance: string): string {
  return utterance
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripFillers(normalizedUtterance: string): string {
  let remaining = normalizedUtterance;
  let hasChanged = true;
  while (hasChanged) {
    hasChanged = false;
    for (const filler of LEADING_FILLERS) {
      if (remaining.startsWith(`${filler} `)) {
        remaining = remaining.slice(filler.length + 1);
        hasChanged = true;
      }
    }
    for (const filler of TRAILING_FILLERS) {
      if (remaining.endsWith(` ${filler}`)) {
        remaining = remaining.slice(0, remaining.length - filler.length - 1);
        hasChanged = true;
      }
    }
  }
  return remaining;
}

/*
  The instant command an utterance asks for, or null when it should go to
  the agent.
*/
export function matchInstantCommand(utterance: string): InstantCommandId | null {
  const normalizedUtterance = normalizeUtterance(utterance);
  if (normalizedUtterance.length === 0) {
    return null;
  }
  return (
    PHRASE_TO_COMMAND.get(normalizedUtterance) ??
    PHRASE_TO_COMMAND.get(stripFillers(normalizedUtterance)) ??
    null
  );
}

/*
  Every phrase the matcher knows, for biasing speech recognition toward them.
*/
export function getInstantCommandPhrases(): string[] {
  return [...PHRASE_TO_COMMAND.keys()];
}
