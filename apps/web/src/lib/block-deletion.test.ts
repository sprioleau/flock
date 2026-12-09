import { createDemoDocument } from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import { deleteBlockAndReselect, getReselectCandidates } from "./block-deletion";
import { createEditorStore } from "./editor-store";

/*
  The demo email: sec_hero holds [txt_lead, img_hero, btn_prim], sec_urge holds [txt_push] and
  row_cols holds col_left > [txt_farm] beside col_rght > [txt_brew].
*/
function createLoadedStore() {
  const store = createEditorStore();
  store.getState().applyServerSnapshot({ doc: createDemoDocument(), headVersion: 1 });
  return store;
}

function deleteAndReadSelection(blockId: string) {
  const store = createLoadedStore();
  store.getState().selectBlock(blockId);
  const isDeleted = deleteBlockAndReselect({ state: store.getState(), blockId });
  return { store, isDeleted, selectedBlockId: store.getState().selectedBlockId };
}

describe("deleteBlockAndReselect", () => {
  it("removes the block as one pending removeBlock op and selects the next sibling", () => {
    const { store, isDeleted, selectedBlockId } = deleteAndReadSelection("img_hero");
    expect(isDeleted).toBe(true);
    expect(store.getState().doc.img_hero).toBeUndefined();
    expect(store.getState().pendingOps).toHaveLength(1);
    expect(selectedBlockId).toBe("btn_prim");
  });

  it("selects the previous sibling when the last child is deleted", () => {
    expect(deleteAndReadSelection("btn_prim").selectedBlockId).toBe("img_hero");
  });

  it("selects the parent when the only child is deleted", () => {
    expect(deleteAndReadSelection("txt_push").selectedBlockId).toBe("sec_urge");
  });

  it("climbs to the nearest surviving ancestor when the removal drops an emptied column", () => {
    const { store, selectedBlockId } = deleteAndReadSelection("txt_farm");
    expect(store.getState().doc.col_left).toBeUndefined();
    expect(selectedBlockId).toBe("row_cols");
  });

  it("refuses the email root and unknown ids without dispatching", () => {
    for (const blockId of ["root", "nope"]) {
      const { store, isDeleted } = deleteAndReadSelection(blockId);
      expect(isDeleted).toBe(false);
      expect(store.getState().pendingOps).toHaveLength(0);
    }
  });
});

describe("getReselectCandidates", () => {
  it("prefers next, then previous, then the ancestors up to (not including) the email", () => {
    expect(getReselectCandidates({ doc: createDemoDocument(), blockId: "img_hero" })).toEqual([
      "btn_prim",
      "txt_lead",
      "sec_hero",
    ]);
    expect(getReselectCandidates({ doc: createDemoDocument(), blockId: "txt_farm" })).toEqual([
      "col_left",
      "row_cols",
      "sec_orgn",
    ]);
  });
});
