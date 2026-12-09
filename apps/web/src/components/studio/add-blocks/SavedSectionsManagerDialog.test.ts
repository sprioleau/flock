import { describe, expect, it } from "vitest";
import { renameSavedSectionInList } from "./SavedSectionsManagerDialog";

const savedSections = [
  { _id: "section-a", name: "Hero", blockCount: 3 },
  { _id: "section-b", name: "Footer", blockCount: 2 },
];

describe("renameSavedSectionInList", () => {
  it("renames only the edited section so the palette and manager agree at once", () => {
    const updated = renameSavedSectionInList(savedSections, {
      savedSectionId: "section-b",
      name: "Legal footer",
    });

    expect(updated[1]).toEqual({ _id: "section-b", name: "Legal footer", blockCount: 2 });
    expect(updated[0]).toBe(savedSections[0]);
  });
});
