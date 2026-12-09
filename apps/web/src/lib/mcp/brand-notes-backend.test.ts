// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "@convex/_generated/api";
import schema from "@convex/schema";
import { MOCK_BRAND_KIT, buildSaveBrandKitPayload } from "@/lib/brand-kit";

/*
  updateBrandKitNotes through the real Convex code: only the owner may write,
  append keeps what is there, replace overwrites, the 4000 character cap holds
  and the notes come back from every kit read the brand context uses.
*/

const modules = import.meta.glob([
  "../../../../../convex/**/*.{ts,js}",
  "!**/*.d.ts",
  "!**/*.test.ts",
]);

const OWNER = "session-notes-owner";
const STRANGER = "session-notes-stranger";

async function createKit() {
  const t = convexTest(schema, modules);
  await t.mutation(api.brandKits.saveBrandKit, { sessionId: OWNER, brandKit: buildSaveBrandKitPayload({ ...MOCK_BRAND_KIT, name: "Acme" }) });
  const kits = await t.query(api.brandKits.listBrandKits, { sessionId: OWNER });
  return { t, kitId: kits[0]!.kitId };
}

describe("updateBrandKitNotes", () => {
  it("refuses someone else's kit and leaves the notes alone", async () => {
    const { t, kitId } = await createKit();
    await t.mutation(api.brandKits.updateBrandKitNotes, { sessionId: OWNER, kitId, notes: "Mine" });
    await expect(
      t.mutation(api.brandKits.updateBrandKitNotes, { sessionId: STRANGER, kitId, notes: "Hijack", mode: "replace" }),
    ).rejects.toThrow("isn't in your list");
    const kit = await t.query(api.brandKits.getBrandKitById, { sessionId: OWNER, kitId });
    expect(kit?.notes).toBe("Mine");
  });

  it("replaces by default and appends as a new paragraph", async () => {
    const { t, kitId } = await createKit();
    await t.mutation(api.brandKits.updateBrandKitNotes, { sessionId: OWNER, kitId, notes: "Rule A" });
    expect(await t.mutation(api.brandKits.updateBrandKitNotes, { sessionId: OWNER, kitId, notes: "Rule B", mode: "append" })).toBe(
      "Rule A\n\nRule B",
    );
    expect(await t.mutation(api.brandKits.updateBrandKitNotes, { sessionId: OWNER, kitId, notes: "Only C", mode: "replace" })).toBe("Only C");
  });

  it("appends to empty notes without a leading gap and clears on an empty replace", async () => {
    const { t, kitId } = await createKit();
    expect(await t.mutation(api.brandKits.updateBrandKitNotes, { sessionId: OWNER, kitId, notes: " First ", mode: "append" })).toBe("First");
    await t.mutation(api.brandKits.updateBrandKitNotes, { sessionId: OWNER, kitId, notes: "", mode: "replace" });
    const kit = await t.query(api.brandKits.getBrandKitById, { sessionId: OWNER, kitId });
    expect(kit?.notes).toBeUndefined();
  });

  it("accepts exactly 4000 characters and refuses 4001, including through append", async () => {
    const { t, kitId } = await createKit();
    await t.mutation(api.brandKits.updateBrandKitNotes, { sessionId: OWNER, kitId, notes: "x".repeat(4000) });
    await expect(t.mutation(api.brandKits.updateBrandKitNotes, { sessionId: OWNER, kitId, notes: "x".repeat(4001) })).rejects.toThrow("at most 4000");
    await expect(
      t.mutation(api.brandKits.updateBrandKitNotes, { sessionId: OWNER, kitId, notes: "more", mode: "append" }),
    ).rejects.toThrow("at most 4000");
    const kit = await t.query(api.brandKits.getBrandKitById, { sessionId: OWNER, kitId });
    expect(kit?.notes).toHaveLength(4000);
  });

  it("shows up in getActiveBrandKit and getBrandKitForCanvas and survives a re-save of the kit", async () => {
    const { t, kitId } = await createKit();
    await t.mutation(api.brandKits.updateBrandKitNotes, { sessionId: OWNER, kitId, notes: "No emoji." });
    expect((await t.query(api.brandKits.getActiveBrandKit, { sessionId: OWNER }))?.notes).toBe("No emoji.");
    const { canvasId } = await t.mutation(api.documents.createDocument, { sessionId: OWNER, name: "D", shouldSeedEmpty: true });
    await t.mutation(api.brandKits.bindKitToCanvas, { canvasId, sessionId: OWNER, kitId });
    expect((await t.query(api.brandKits.getBrandKitForCanvas, { canvasId }))?.kit.notes).toBe("No emoji.");
    await t.mutation(api.brandKits.saveBrandKit, { sessionId: OWNER, brandKit: buildSaveBrandKitPayload({ ...MOCK_BRAND_KIT, name: "Acme 2" }) });
    expect((await t.query(api.brandKits.getBrandKitById, { sessionId: OWNER, kitId }))?.notes).toBe("No emoji.");
  });
});
