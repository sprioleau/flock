import { describe, expect, it } from "vitest";
import { applyDraftGroupUpdate } from "./use-draft-group-actions";

const groups = [
  { _id: "group-a", name: "Dark theme", description: "Night readers", orderIndex: 0 },
  { _id: "group-b", name: "Light theme", orderIndex: 1 },
];

describe("applyDraftGroupUpdate", () => {
  it("renames only the edited group so every group list shows the new name at once", () => {
    const updated = applyDraftGroupUpdate(groups, {
      groupId: "group-b",
      name: "Daylight",
      description: "Morning sends",
    });

    expect(updated[1]).toEqual({
      _id: "group-b",
      name: "Daylight",
      description: "Morning sends",
      orderIndex: 1,
    });
    expect(updated[0]).toBe(groups[0]);
  });

  it("clears the description when the edit leaves it empty, as the server does", () => {
    const updated = applyDraftGroupUpdate(groups, {
      groupId: "group-a",
      name: "Dark theme",
      description: null,
    });

    expect(updated[0]).toEqual({ _id: "group-a", name: "Dark theme", orderIndex: 0 });
    expect("description" in (updated[0] ?? {})).toBe(false);
  });
});
