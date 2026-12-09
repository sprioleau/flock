import { describe, expect, it } from "vitest";
import { getCanvasKeyCommand, type CanvasKeyEvent } from "./canvas-key-commands";

/*
  A stand-in element: tag, contenteditable flag and the ancestor selectors
  it sits inside (what `closest` would find).
*/
function element({
  tagName,
  isContentEditable = false,
  insideSelectors = [],
}: {
  tagName: string;
  isContentEditable?: boolean;
  insideSelectors?: string[];
}) {
  return {
    tagName,
    isContentEditable,
    closest: (selector: string) =>
      insideSelectors.some((inside) => selector.includes(inside)) ? {} : null,
  } as unknown as EventTarget;
}

const canvasSurface = element({ tagName: "DIV" });
const body = element({ tagName: "BODY" });
const toolbarButton = element({ tagName: "BUTTON" });

function press(key: string, { target, ...modifiers }: Partial<CanvasKeyEvent>) {
  return getCanvasKeyCommand({
    key,
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    target: target ?? canvasSurface,
    ...modifiers,
  });
}

describe("canvas key commands", () => {
  it("maps Delete and Backspace to deleting the block", () => {
    expect(press("Delete", {})).toBe("deleteBlock");
    expect(press("Backspace", { target: body })).toBe("deleteBlock");
  });

  it("undoes with either ⌘Z or Ctrl+Z, whatever the platform", () => {
    expect(press("z", { metaKey: true })).toBe("undo");
    expect(press("z", { ctrlKey: true, target: toolbarButton })).toBe("undo");
  });

  it("redoes with ⇧⌘Z, Ctrl+Shift+Z and Ctrl+Y", () => {
    expect(press("Z", { metaKey: true, shiftKey: true })).toBe("redo");
    expect(press("Z", { ctrlKey: true, shiftKey: true })).toBe("redo");
    expect(press("y", { ctrlKey: true })).toBe("redo");
  });

  it("matches the physical Z key on layouts where it types another letter", () => {
    expect(press("я", { metaKey: true, code: "KeyZ" })).toBe("undo");
  });

  it("leaves other combos alone", () => {
    expect(press("z", {})).toBeNull();
    expect(press("z", { metaKey: true, altKey: true })).toBeNull();
    expect(press("z", { metaKey: true, ctrlKey: true })).toBeNull();
    expect(press("y", { metaKey: true })).toBeNull();
    expect(press("Delete", { metaKey: true })).toBeNull();
    expect(press("Backspace", { shiftKey: true })).toBeNull();
  });

  it("never answers inside text editing or form fields", () => {
    const editor = element({ tagName: "DIV", isContentEditable: true });
    for (const target of [editor, element({ tagName: "INPUT" }), element({ tagName: "TEXTAREA" }), element({ tagName: "SELECT" })]) {
      expect(press("Backspace", { target })).toBeNull();
      expect(press("z", { metaKey: true, target })).toBeNull();
      expect(press("z", { metaKey: true, shiftKey: true, target })).toBeNull();
    }
    expect(press("Delete", { target: element({ tagName: "DIV", insideSelectors: [".ProseMirror"] }) })).toBeNull();
    expect(press("Delete", { target: element({ tagName: "DIV", insideSelectors: ["role='combobox'"] }) })).toBeNull();
  });

  it("never answers inside an open dialog, menu or listbox", () => {
    for (const inside of ["role='dialog'", "role='menu'", "role='listbox'", "aria-modal='true'"]) {
      const target = element({ tagName: "BUTTON", insideSelectors: [inside] });
      expect(press("Delete", { target })).toBeNull();
      expect(press("z", { metaKey: true, target })).toBeNull();
    }
  });

  it("skips events already handled or mid-composition", () => {
    expect(press("Delete", { defaultPrevented: true })).toBeNull();
    expect(press("Backspace", { isComposing: true })).toBeNull();
  });
});
