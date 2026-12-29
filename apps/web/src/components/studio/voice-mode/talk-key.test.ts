import { describe, expect, it } from "vitest";
import { getCanTalkFrom, getIsTalkKey, type TalkKeyEvent } from "./talk-key";

function buildTarget({
  tagName = "DIV",
  isContentEditable = false,
  matches = [],
}: {
  tagName?: string;
  isContentEditable?: boolean;
  /*
    Fragments of the selectors this element (or an ancestor) matches.
  */
  matches?: string[];
}): EventTarget {
  return {
    tagName,
    isContentEditable,
    closest: (selector: string) => (matches.some((fragment) => selector.includes(fragment)) ? {} : null),
  } as unknown as EventTarget;
}

function buildEvent(overrides: Partial<TalkKeyEvent> = {}): TalkKeyEvent {
  return {
    code: "Space",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    target: buildTarget({}),
    ...overrides,
  };
}

describe("getIsTalkKey", () => {
  it("is a plain Space", () => {
    expect(getIsTalkKey(buildEvent())).toBe(true);
    expect(getIsTalkKey(buildEvent({ code: "KeyA" }))).toBe(false);
  });

  it("is not Space with a modifier", () => {
    expect(getIsTalkKey(buildEvent({ shiftKey: true }))).toBe(false);
    expect(getIsTalkKey(buildEvent({ metaKey: true }))).toBe(false);
  });
});

describe("getCanTalkFrom", () => {
  it("talks from the canvas and from a block", () => {
    expect(getCanTalkFrom(buildTarget({}))).toBe(true);
    expect(getCanTalkFrom(buildTarget({ tagName: "BODY" }))).toBe(true);
  });

  it("leaves Space to text fields and the inline editor", () => {
    expect(getCanTalkFrom(buildTarget({ tagName: "TEXTAREA" }))).toBe(false);
    expect(getCanTalkFrom(buildTarget({ tagName: "INPUT" }))).toBe(false);
    expect(getCanTalkFrom(buildTarget({ isContentEditable: true }))).toBe(false);
    expect(getCanTalkFrom(buildTarget({ matches: [".ProseMirror"] }))).toBe(false);
  });

  it("leaves Space to buttons, links and open dialogs", () => {
    expect(getCanTalkFrom(buildTarget({ tagName: "BUTTON", matches: ["button"] }))).toBe(false);
    expect(getCanTalkFrom(buildTarget({ matches: ["[role='tab']"] }))).toBe(false);
    expect(getCanTalkFrom(buildTarget({ matches: ["[role='dialog']"] }))).toBe(false);
  });

  it("ignores a target that is not an element", () => {
    expect(getCanTalkFrom(null)).toBe(false);
  });
});
