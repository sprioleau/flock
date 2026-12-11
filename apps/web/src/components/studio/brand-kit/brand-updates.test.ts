import { describe, expect, it } from "vitest";
import { getPendingBrandUpdates, joinDraftNames, type BrandStatusDraft } from "./brand-updates";

/*
  The one rule behind every brand update dot. The draft header dot and the
  toolbar's canvas dot both read it, so these cases are what keeps the two
  from ever disagreeing about a draft.
*/

const binding = { kitId: "kit_1", name: "Allbirds", revision: 3 };
const TOKEN = "kit_1:r3";

function draft(documentId: string, state: string): BrandStatusDraft {
  return { documentId, name: documentId, state, targetVariation: { id: "v1", name: "Light" } };
}

const drafts = [
  draft("outdated", "outdated"),
  draft("never", "never-applied"),
  draft("current", "current"),
  draft("overridden", "overridden"),
];

describe("getPendingBrandUpdates", () => {
  it("is null when the canvas has no brand kit bound", () => {
    expect(
      getPendingBrandUpdates({ binding: null, drafts, readDismissedToken: () => null }),
    ).toBeNull();
  });

  it("flags outdated and never-applied drafts, never current or overridden ones", () => {
    const pending = getPendingBrandUpdates({ binding, drafts, readDismissedToken: () => null });
    expect(pending?.drafts.map((entry) => entry.documentId)).toEqual(["outdated", "never"]);
    expect(pending?.token).toBe(TOKEN);
  });

  it("hides a draft dismissed for this exact kit revision", () => {
    const pending = getPendingBrandUpdates({
      binding,
      drafts,
      readDismissedToken: (documentId) => (documentId === "outdated" ? TOKEN : null),
    });
    expect(pending?.drafts.map((entry) => entry.documentId)).toEqual(["never"]);
  });

  it("re-arms a dismissal once the kit revision moves on", () => {
    const pending = getPendingBrandUpdates({
      binding,
      drafts,
      readDismissedToken: () => "kit_1:r2",
    });
    expect(pending?.drafts).toHaveLength(2);
  });
});

describe("joinDraftNames", () => {
  it("names one, two and three drafts without a serial comma", () => {
    expect(joinDraftNames(["A"])).toBe("“A”");
    expect(joinDraftNames(["A", "B"])).toBe("“A” and “B”");
    expect(joinDraftNames(["A", "B", "C"])).toBe("“A”, “B” and “C”");
  });

  it("summarises the rest past three", () => {
    expect(joinDraftNames(["A", "B", "C", "D", "E"])).toBe("“A”, “B” and 3 more");
  });
});
