/*
  Key routing for the canvas editing commands (Figma style): Delete and
  Backspace remove the selected block, ⌘Z / Ctrl+Z undo, ⇧⌘Z / Ctrl+Shift+Z
  and Ctrl+Y redo.

  Hand-rolled rather than bound through react-hotkeys-hook, for two reasons
  the library cannot express:
  - Its `mod` decides between ⌘ and Ctrl by sniffing navigator.userAgent
    for "mac" (and excluding iPad). Any browser whose user agent does not say
    Mac (an iPad with a keyboard, a spoofed or "desktop site" agent, the
    Playwright Chrome profile) silently ignored ⌘Z, while the tooltip,
    which uses getIsApplePlatform, still advertised ⌘Z. Here either
    modifier works, so the binding never depends on the user agent.
  - Its guard only looks at the focused element's own tag and role. A
    button inside an open menu, popover or dialog still undid the canvas
    behind it. Here anything inside an overlay keeps its keys.

  The router is pure (duck-typed event and target) so the guard is unit
  tested without a DOM.
*/

export type CanvasKeyCommand = "deleteBlock" | "undo" | "redo";

export interface CanvasKeyEvent {
  key: string;
  code?: string;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
  target: EventTarget | null;
}

/*
  The parts of a DOM element the guard reads.
*/
interface KeyTargetLike {
  tagName: string;
  isContentEditable?: boolean;
  closest: (selector: string) => unknown;
}

/*
  Open overlays own their keys: dialogs, menus, listboxes, popovers (Base UI popups carry role dialog) and the
  ProseMirror text editor (matched by class as well as contenteditable, so a
  focused child of the editor's chrome counts too).
*/
const OVERLAY_SELECTOR = [
  "[role='dialog']",
  "[role='alertdialog']",
  "[role='menu']",
  "[role='menubar']",
  "[role='listbox']",
  "[aria-modal='true']",
  ".ProseMirror",
].join(",");

const FORM_FIELD_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/*
  Focus roles that mean "a control is taking keys" even on a plain element.
*/
const TYPING_ROLE_SELECTOR = "[role='textbox'],[role='combobox'],[role='searchbox'],[role='spinbutton'],[role='slider']";

function getKeyTarget(target: EventTarget | null): KeyTargetLike | null {
  if (target === null || typeof target !== "object") {
    return null;
  }
  const candidate = target as Partial<KeyTargetLike>;
  return typeof candidate.tagName === "string" && typeof candidate.closest === "function"
    ? (candidate as KeyTargetLike)
    : null;
}

/*
  True when focus sits somewhere the canvas may answer: the canvas, the
  page body, a block, the layers tree or a plain toolbar button. False in
  text editing, form fields and overlays.
*/
export function getIsCanvasKeyTarget(target: EventTarget | null): boolean {
  const element = getKeyTarget(target);
  if (element === null) {
    return false;
  }
  if (element.isContentEditable === true || FORM_FIELD_TAGS.has(element.tagName)) {
    return false;
  }
  return element.closest(OVERLAY_SELECTOR) === null && element.closest(TYPING_ROLE_SELECTOR) === null;
}

function getIsLetterKey(event: CanvasKeyEvent, letter: "z" | "y"): boolean {
  return event.key.toLowerCase() === letter || event.code === `Key${letter.toUpperCase()}`;
}

/*
  Which command a keydown asks for, or null. Exactly one of ⌘ or Ctrl
  counts as the command modifier; Alt never does.
*/
export function getCanvasKeyCommand(event: CanvasKeyEvent): CanvasKeyCommand | null {
  if (event.defaultPrevented === true || event.isComposing === true || event.altKey) {
    return null;
  }
  const hasCommandModifier = event.metaKey !== event.ctrlKey;
  let command: CanvasKeyCommand | null = null;
  if (!event.metaKey && !event.ctrlKey && !event.shiftKey) {
    if (event.key === "Delete" || event.key === "Backspace") {
      command = "deleteBlock";
    }
  } else if (hasCommandModifier && getIsLetterKey(event, "z")) {
    command = event.shiftKey ? "redo" : "undo";
  } else if (event.ctrlKey && !event.metaKey && !event.shiftKey && getIsLetterKey(event, "y")) {
    command = "redo";
  }
  if (command === null) {
    return null;
  }
  return getIsCanvasKeyTarget(event.target) ? command : null;
}
