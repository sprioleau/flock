import { describe, expect, it } from "vitest";
import { renameAssetInList } from "./LibraryPanel";

const assets = [
  { _id: "asset-a", name: "Hero", kind: "uploaded" },
  { _id: "asset-b", name: "Footer", kind: "generated" },
];

describe("renameAssetInList", () => {
  it("renames only the edited image so every open library shows it at once", () => {
    const updated = renameAssetInList(assets, { assetId: "asset-a", name: "Spring hero" });

    expect(updated[0]).toEqual({ _id: "asset-a", name: "Spring hero", kind: "uploaded" });
    expect(updated[1]).toBe(assets[1]);
  });
});
