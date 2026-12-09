import { describe, expect, it } from "vitest";
import { buildDraftActionsModel, getDraftGroupMoveDestinations } from "./draft-actions";
import { UNGROUPED_DRAFT_GROUP_KEY } from "./draft-group-layout";

const UNGROUPED = { groupId: UNGROUPED_DRAFT_GROUP_KEY, name: "Ungrouped" };
const GROUPS = [
  UNGROUPED,
  { groupId: "group-dark", name: "Dark theme" },
  { groupId: "group-light", name: "Light theme" },
] as const;

describe("getDraftGroupMoveDestinations", () => {
  it("never offers the draft's current group as a move destination", () => {
    expect(
      getDraftGroupMoveDestinations({ groups: GROUPS, currentGroupId: "group-light" }),
    ).toEqual([UNGROUPED, { groupId: "group-dark", name: "Dark theme" }]);
  });
});

describe("buildDraftActionsModel", () => {
  it("offers no move on a canvas whose only group holds the draft", () => {
    /*
      The bug this menu replaced: with one group the ⋯ had nothing to offer
      and was disabled. Now the menu still opens; only the move is unavailable.
    */
    const model = buildDraftActionsModel({
      currentGroupId: UNGROUPED_DRAFT_GROUP_KEY,
      groups: [UNGROUPED],
      draftCount: 1,
      isImported: false,
    });
    expect(model.isMoveAvailable).toBe(false);
    expect(model.moveDestinations).toEqual([]);
  });

  it("offers every other group as a move destination", () => {
    const model = buildDraftActionsModel({
      currentGroupId: "group-dark",
      groups: GROUPS,
      draftCount: 3,
      isImported: false,
    });
    expect(model.isMoveAvailable).toBe(true);
    expect(model.moveDestinations.map((group) => group.name)).toEqual([
      "Ungrouped",
      "Light theme",
    ]);
  });

  it("keeps the last draft on a canvas from being deleted, and says why", () => {
    const model = buildDraftActionsModel({
      currentGroupId: UNGROUPED_DRAFT_GROUP_KEY,
      groups: [UNGROUPED],
      draftCount: 1,
      isImported: false,
    });
    expect(model.isDeleteShown).toBe(true);
    expect(model.isDeleteDisabled).toBe(true);
    expect(model.deleteHint).toBe("A canvas keeps at least one draft");
  });

  it("allows deleting a draft that has siblings", () => {
    const model = buildDraftActionsModel({
      currentGroupId: UNGROUPED_DRAFT_GROUP_KEY,
      groups: [UNGROUPED],
      draftCount: 2,
      isImported: false,
    });
    expect(model.isDeleteDisabled).toBe(false);
    expect(model.deleteHint).toBeUndefined();
  });

  it("offers no plain delete for an imported draft, which rolls back instead", () => {
    const model = buildDraftActionsModel({
      currentGroupId: UNGROUPED_DRAFT_GROUP_KEY,
      groups: [UNGROUPED],
      draftCount: 2,
      isImported: true,
    });
    expect(model.isDeleteShown).toBe(false);
  });
});
