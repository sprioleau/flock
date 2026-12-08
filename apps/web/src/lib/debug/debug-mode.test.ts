import { describe, expect, it } from "vitest";
import { isDebugToggleShortcut, parseStoredDebugMode, resolveDebugParam } from "./debug-mode";

const NO_MODIFIERS = { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };

describe("resolveDebugParam", () => {
  it("turns debug mode on for ?debug=1 and its spellings", () => {
    expect(resolveDebugParam("?debug=1")).toBe(true);
    expect(resolveDebugParam("?draft=abc&debug=TRUE")).toBe(true);
    expect(resolveDebugParam("?debug=on")).toBe(true);
  });

  it("turns debug mode off for ?debug=0", () => {
    expect(resolveDebugParam("?debug=0")).toBe(false);
    expect(resolveDebugParam("?debug=off")).toBe(false);
  });

  it("leaves the stored value alone when the URL says nothing usable", () => {
    expect(resolveDebugParam("")).toBeNull();
    expect(resolveDebugParam("?draft=abc")).toBeNull();
    expect(resolveDebugParam("?debug=maybe")).toBeNull();
  });
});

describe("isDebugToggleShortcut", () => {
  it("matches Ctrl or Cmd with Alt, Shift and D", () => {
    expect(
      isDebugToggleShortcut({ ...NO_MODIFIERS, code: "KeyD", ctrlKey: true, altKey: true, shiftKey: true }),
    ).toBe(true);
    expect(
      isDebugToggleShortcut({ ...NO_MODIFIERS, code: "KeyD", metaKey: true, altKey: true, shiftKey: true }),
    ).toBe(true);
  });

  it("ignores everyday shortcuts that share some of those keys", () => {
    expect(isDebugToggleShortcut({ ...NO_MODIFIERS, code: "KeyD", metaKey: true })).toBe(false);
    expect(
      isDebugToggleShortcut({ ...NO_MODIFIERS, code: "KeyD", metaKey: true, shiftKey: true }),
    ).toBe(false);
    expect(
      isDebugToggleShortcut({ ...NO_MODIFIERS, code: "KeyS", ctrlKey: true, altKey: true, shiftKey: true }),
    ).toBe(false);
  });
});

describe("parseStoredDebugMode", () => {
  it("is off unless the stored flag is exactly on", () => {
    expect(parseStoredDebugMode(null)).toBe(false);
    expect(parseStoredDebugMode("true")).toBe(false);
    expect(parseStoredDebugMode("1")).toBe(true);
  });
});
