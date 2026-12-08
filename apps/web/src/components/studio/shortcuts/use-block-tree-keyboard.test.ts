import { describe, expect, it, vi } from "vitest";

vi.mock("../add-blocks/scroll-block-into-view", () => ({ scrollBlockIntoView: () => {} }));

import { getBlockTreeKeyAction, type BlockTreeKeyEvent } from "./use-block-tree-keyboard";

/*
  A stand-in element: tag, contenteditable flag, own attributes and the
  ancestor selectors it sits inside (what `closest` would find).
*/
function element({
  tagName,
  isContentEditable = false,
  attributes = [],
  insideSelectors = [],
}: {
  tagName: string;
  isContentEditable?: boolean;
  attributes?: string[];
  insideSelectors?: string[];
}) {
  return {
    tagName,
    isContentEditable,
    hasAttribute: (name: string) => attributes.includes(name),
    closest: (selector: string) =>
      insideSelectors.some((inside) => selector.includes(inside)) ? {} : null,
  } as unknown as EventTarget;
}

const canvasSurface = element({ tagName: "DIV", attributes: ["data-frames-scroller"] });
const body = element({ tagName: "BODY" });

function press(key: string, { target, ...modifiers }: Partial<BlockTreeKeyEvent>) {
  return getBlockTreeKeyAction({
    key,
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    target: target ?? null,
    ...modifiers,
  });
}

describe("block tree keys on the canvas", () => {
  it("maps Enter to child and Shift+Enter to parent", () => {
    expect(press("Enter", { target: canvasSurface })).toBe("child");
    expect(press("Enter", { target: canvasSurface, shiftKey: true })).toBe("parent");
  });

  it("maps Down and Right to the next sibling, Up and Left to the previous one", () => {
    expect(press("ArrowDown", { target: canvasSurface })).toBe("next");
    expect(press("ArrowRight", { target: body })).toBe("next");
    expect(press("ArrowUp", { target: canvasSurface })).toBe("previous");
    expect(press("ArrowLeft", { target: body })).toBe("previous");
  });

  it("ignores other keys and modifier combos", () => {
    expect(press("a", { target: canvasSurface })).toBeNull();
    expect(press("Enter", { target: canvasSurface, metaKey: true })).toBeNull();
    expect(press("ArrowDown", { target: canvasSurface, shiftKey: true })).toBeNull();
    expect(press("ArrowDown", { target: canvasSurface, altKey: true })).toBeNull();
  });
});

describe("never stealing keys", () => {
  it("stays silent inside the inline text editor (contenteditable)", () => {
    const editor = element({ tagName: "DIV", isContentEditable: true });
    expect(press("Enter", { target: editor })).toBeNull();
    expect(press("ArrowDown", { target: editor })).toBeNull();
  });

  it("treats a focused link inside an email block as the canvas", () => {
    const emailButtonLink = element({ tagName: "A", insideSelectors: ["data-block-id"] });
    expect(press("Enter", { target: emailButtonLink })).toBe("child");
    expect(press("ArrowUp", { target: emailButtonLink })).toBe("previous");
  });

  it("leaves the selected block's action row buttons alone", () => {
    const actionButton = element({
      tagName: "BUTTON",
      insideSelectors: ["data-block-id", "data-block-chrome"],
    });
    expect(press("Enter", { target: actionButton })).toBeNull();
    expect(press("ArrowDown", { target: actionButton })).toBeNull();
  });

  it("stays silent in inputs, textareas and selects", () => {
    for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) {
      expect(press("Enter", { target: element({ tagName }) })).toBeNull();
      expect(press("ArrowUp", { target: element({ tagName }) })).toBeNull();
    }
  });

  it("leaves Enter and arrows to a focused button elsewhere in the studio", () => {
    const toolbarButton = element({ tagName: "BUTTON" });
    expect(press("Enter", { target: toolbarButton })).toBeNull();
    expect(press("ArrowRight", { target: toolbarButton })).toBeNull();
  });

  it("lets breadcrumb buttons hand over arrows and Shift+Enter but keep Enter as their click", () => {
    const segment = element({ tagName: "BUTTON", insideSelectors: ["data-block-tree-nav-scope"] });
    expect(press("ArrowRight", { target: segment })).toBe("next");
    expect(press("Enter", { target: segment, shiftKey: true })).toBe("parent");
    expect(press("Enter", { target: segment })).toBeNull();
  });

  it("stays silent inside menus and dialogs even within the breadcrumb", () => {
    const menuItem = element({
      tagName: "BUTTON",
      insideSelectors: ["data-block-tree-nav-scope", "role='menu'"],
    });
    expect(press("ArrowDown", { target: menuItem })).toBeNull();
  });

  it("ignores events another handler already consumed or an IME is composing", () => {
    expect(press("Enter", { target: canvasSurface, defaultPrevented: true })).toBeNull();
    expect(press("Enter", { target: canvasSurface, isComposing: true })).toBeNull();
  });
});
