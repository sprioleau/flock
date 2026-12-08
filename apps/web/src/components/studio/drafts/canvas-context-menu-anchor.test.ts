import { describe, expect, it } from "vitest";
import { getCanvasMenuAnchorPoint, getIsKeyboardContextMenu } from "./canvas-context-menu-anchor";

const CANVAS = { left: 300, top: 48, width: 900, height: 700 };

describe("getCanvasMenuAnchorPoint", () => {
  it("opens a right-click menu at the pointer", () => {
    expect(
      getCanvasMenuAnchorPoint({ clientX: 640, clientY: 410, isFromKeyboard: false, canvasRect: CANVAS }),
    ).toEqual({ x: 640, y: 410 });
  });

  it("opens a keyboard menu just inside the canvas, not at the stale pointer", () => {
    expect(
      getCanvasMenuAnchorPoint({ clientX: 0, clientY: 0, isFromKeyboard: true, canvasRect: CANVAS }),
    ).toEqual({ x: 324, y: 72 });
  });
});

describe("getIsKeyboardContextMenu", () => {
  it("treats Shift+F10 and the menu key as keyboard opens", () => {
    expect(getIsKeyboardContextMenu({ detail: 0, clientX: 0, clientY: 0 })).toBe(true);
    expect(getIsKeyboardContextMenu({ detail: 0, clientX: 310, clientY: 60, pointerType: "" })).toBe(true);
  });

  it("treats a mouse right-click as a pointer open", () => {
    expect(getIsKeyboardContextMenu({ detail: 1, clientX: 640, clientY: 410, pointerType: "mouse" })).toBe(false);
    expect(getIsKeyboardContextMenu({ detail: 0, clientX: 640, clientY: 410, pointerType: "mouse" })).toBe(false);
  });
});
