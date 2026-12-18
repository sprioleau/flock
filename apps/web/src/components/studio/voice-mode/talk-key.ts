import { getIsCanvasKeyTarget } from "../shortcuts/canvas-key-commands";

/*
  The talk key: hold Space on the canvas to speak.

  Space is the natural push-to-talk key, and it is also how a focused button
  is pressed. So the key only talks when focus is somewhere Space would
  otherwise do nothing: the canvas, the page, a block. On a button, link,
  tab or other control it keeps its normal meaning, and in a text field or
  an open dialog it keeps typing. The voice bar's own mic button is the
  fallback for those moments (press and hold it).

  Pure (duck-typed event and target) so the guard is unit tested without a
  DOM, the same way canvas-key-commands.ts is.
*/

export interface TalkKeyEvent {
  code: string;
  repeat?: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
  target: EventTarget | null;
}

const PRESSABLE_SELECTOR = [
  "button",
  "a[href]",
  "summary",
  "[role='button']",
  "[role='link']",
  "[role='tab']",
  "[role='switch']",
  "[role='checkbox']",
  "[role='radio']",
  "[role='menuitem']",
  "[role='option']",
].join(",");

export function getIsTalkKey(event: TalkKeyEvent): boolean {
  return (
    event.code === "Space" &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey &&
    event.isComposing !== true
  );
}

/*
  True when a Space press at this target should open the microphone.
*/
export function getCanTalkFrom(target: EventTarget | null): boolean {
  if (!getIsCanvasKeyTarget(target)) {
    return false;
  }
  const element = target as { closest?: (selector: string) => unknown };
  return typeof element.closest === "function" && element.closest(PRESSABLE_SELECTOR) === null;
}
