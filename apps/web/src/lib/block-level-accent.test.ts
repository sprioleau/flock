import { describe, expect, it } from "vitest";
import type { BlockType } from "@flock/email-sdk";
import { BLOCK_TYPE_LABELS } from "./block-display-label";
import {
  getBlockLevel,
  getLevelForKind,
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

  it("colours each level with its own hue in every non-drop state", () => {
    const levelTokens = {
      text: "--canvas-level-content",
      column: "--canvas-level-column",
      row: "--canvas-level-row",
      section: "--canvas-level-section",
    } as const;
    for (const [type, token] of Object.entries(levelTokens) as [keyof typeof levelTokens, string][]) {
      for (const state of ["selected", "preview", "parent", "pointer"] as const) {
        const className = outlineOf(type, state);
        expect(className).toContain(`[--block-level-color:var(${token})]`);
        expect(className).toContain("after:border-(color:--block-level-color)");
      }
    }
  });

  it("gives a drop target its own token instead of the level hue", () => {
    expect(outlineOf("row", "drop")).toContain("after:border-canvas-drop");
    expect(outlineOf("row", "drop")).not.toContain("after:border-(color:--block-level-color)");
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

describe("layer kinds", () => {
  it("maps display kinds to the level their block sits at", () => {
    expect(getLevelForKind({ kind: "section" })).toBe("section");
    expect(getLevelForKind({ kind: "row" })).toBe("row");
    expect(getLevelForKind({ kind: "column" })).toBe("column");
    expect(getLevelForKind({ kind: "heading" })).toBe("content");
    expect(getLevelForKind({ kind: "logo" })).toBe("content");
  });
});
