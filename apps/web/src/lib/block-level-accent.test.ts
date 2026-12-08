import { describe, expect, it } from "vitest";
import type { BlockType } from "@flock/email-sdk";
import { BLOCK_TYPE_LABELS } from "./block-display-label";
import {
  getBlockLevel,
  getBlockOutlineClassName,
  type BlockOutlineState,
} from "./block-level-accent";

const STATES: BlockOutlineState[] = ["selected", "preview", "parent", "pointer", "drop"];

function outlineOf(type: BlockType, state: BlockOutlineState): string {
  return getBlockOutlineClassName({ block: { type }, state });
}

describe("levels", () => {
  it("classifies every block type the SDK has", () => {
    for (const type of Object.keys(BLOCK_TYPE_LABELS) as BlockType[]) {
      expect(getBlockLevel({ block: { type } })).toBeDefined();
    }
  });

  it("puts every leaf type on the content level", () => {
    for (const type of ["text", "button", "image", "divider", "link", "code", "spacer"] as const) {
      expect(getBlockLevel({ block: { type } })).toBe("content");
    }
  });
});

describe("outline states", () => {
  it("reserves SOLID for the selection; every other state is dashed", () => {
    for (const state of STATES) {
      const className = outlineOf("text", state);
      if (state === "selected") {
        expect(className).toContain("after:border-solid");
      } else {
        expect(className).toContain("after:border-dashed");
        expect(className).not.toContain("after:border-solid");
      }
    }
  });

  it("gives selection, pointer guide and drop target three different tokens", () => {
    expect(outlineOf("row", "selected")).toContain("after:border-canvas-selection");
    expect(outlineOf("row", "pointer")).toContain("after:border-canvas-guide");
    expect(outlineOf("row", "drop")).toContain("after:border-canvas-drop");
  });

  it("keeps every stroke at screen size by dividing by the canvas zoom", () => {
    for (const state of STATES) {
      expect(outlineOf("column", state)).toMatch(/border-\[length:calc\([\d.]+px\/var\(--canvas-zoom,1\)\)\]/);
    }
  });

  it("keeps a level's geometry identical across states so nothing moves on click", () => {
    for (const type of ["text", "column", "row", "section"] as const) {
      const geometry = (state: BlockOutlineState) =>
        outlineOf(type, state)
          .split(" ")
          .filter((token) => token.startsWith("after:inset"))
          .join(" ");
      for (const state of STATES) {
        expect(geometry(state)).toBe(geometry("selected"));
      }
    }
  });
});
