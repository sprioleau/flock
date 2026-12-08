import { describe, expect, it } from "vitest";
import type { EmailDocument } from "@flock/email-sdk";
import {
  getFirstChild,
  getNextSibling,
  getParent,
  getPreviousSibling,
  resolveBlockTreeNavigation,
} from "./block-tree-navigation";

/*
  Email > [sec_a (row_a > [col_a > [txt_a, btn_a], col_b > [img_b]]), sec_b (empty)]
  Only the tree fields matter to navigation, so blocks carry no properties.
*/
function block([id, type, parentId, childrenIds = []]: [string, string, string | null, string[]?]) {
  return { id, type, parentId, childrenIds, properties: {} };
}

const doc = Object.fromEntries(
  [
    block(["root", "root", null, ["sec_a", "sec_b"]]),
    block(["sec_a", "section", "root", ["row_a"]]),
    block(["row_a", "row", "sec_a", ["col_a", "col_b"]]),
    block(["col_a", "column", "row_a", ["txt_a", "btn_a"]]),
    block(["col_b", "column", "row_a", ["img_b"]]),
    block(["txt_a", "text", "col_a"]),
    block(["btn_a", "button", "col_a"]),
    block(["img_b", "image", "col_b"]),
    block(["sec_b", "section", "root"]),
  ].map((entry) => [entry.id, entry]),
) as unknown as EmailDocument;

describe("tree helpers", () => {
  it("finds the first child of a container and none for a leaf or empty container", () => {
    expect(getFirstChild({ doc, blockId: "row_a" })).toBe("col_a");
    expect(getFirstChild({ doc, blockId: "txt_a" })).toBeNull();
    expect(getFirstChild({ doc, blockId: "sec_b" })).toBeNull();
  });

  it("answers the root as a section's parent and null above the root", () => {
    expect(getParent({ doc, blockId: "btn_a" })).toBe("col_a");
    expect(getParent({ doc, blockId: "sec_a" })).toBe("root");
    expect(getParent({ doc, blockId: "root" })).toBeNull();
  });

  it("walks siblings without wrapping at either end", () => {
    expect(getNextSibling({ doc, blockId: "col_a" })).toBe("col_b");
    expect(getNextSibling({ doc, blockId: "col_b" })).toBeNull();
    expect(getPreviousSibling({ doc, blockId: "btn_a" })).toBe("txt_a");
    expect(getPreviousSibling({ doc, blockId: "txt_a" })).toBeNull();
  });

  it("treats an unknown id as having nowhere to go", () => {
    expect(getNextSibling({ doc, blockId: "gone" })).toBeNull();
    expect(getFirstChild({ doc, blockId: "gone" })).toBeNull();
  });
});

describe("resolveBlockTreeNavigation", () => {
  it("Enter with nothing selected selects the first section", () => {
    expect(resolveBlockTreeNavigation({ doc, selectedBlockId: null, action: "child" })).toEqual({
      kind: "select",
      blockId: "sec_a",
    });
  });

  it("Enter on a container goes one level deeper", () => {
    expect(resolveBlockTreeNavigation({ doc, selectedBlockId: "row_a", action: "child" })).toEqual({
      kind: "select",
      blockId: "col_a",
    });
  });

  it("Enter on a text or button leaf opens its inline editor", () => {
    expect(resolveBlockTreeNavigation({ doc, selectedBlockId: "btn_a", action: "child" })).toEqual({
      kind: "edit",
      blockId: "btn_a",
    });
  });

  it("Enter on any other leaf or an empty container does nothing", () => {
    expect(resolveBlockTreeNavigation({ doc, selectedBlockId: "img_b", action: "child" })).toEqual({
      kind: "none",
    });
    expect(resolveBlockTreeNavigation({ doc, selectedBlockId: "sec_b", action: "child" })).toEqual({
      kind: "none",
    });
  });

  it("Shift+Enter climbs one level and lands on the email from a section", () => {
    expect(resolveBlockTreeNavigation({ doc, selectedBlockId: "img_b", action: "parent" })).toEqual({
      kind: "select",
      blockId: "col_b",
    });
    expect(resolveBlockTreeNavigation({ doc, selectedBlockId: "sec_a", action: "parent" })).toEqual({
      kind: "select",
      blockId: null,
    });
  });

  it("arrows move between siblings and stop at the ends", () => {
    expect(resolveBlockTreeNavigation({ doc, selectedBlockId: "col_a", action: "next" })).toEqual({
      kind: "select",
      blockId: "col_b",
    });
    expect(resolveBlockTreeNavigation({ doc, selectedBlockId: "col_a", action: "previous" })).toEqual({
      kind: "none",
    });
  });

  it("does nothing for parent or sibling keys while nothing is selected", () => {
    for (const action of ["parent", "next", "previous"] as const) {
      expect(resolveBlockTreeNavigation({ doc, selectedBlockId: null, action })).toEqual({
        kind: "none",
      });
    }
  });
});
