// @vitest-environment edge-runtime
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import schema from "@convex/schema";
import { IMAGE_ANALYSIS_VERSION, type ImageAnalysis } from "@convex/model/imageRegions";

/*
  convex/imageRegions.ts against convex-test's in-memory backend: an
  analysis lands on every row of the caller's that shows the file (its
  library row and its kit source image), never on anyone else's, and
  never counts as a kit edit.
*/
const modules = import.meta.glob(["../../../../../convex/**/*.{ts,js}", "!**/*.d.ts", "!**/*.test.ts"]);

const OWNER = "session-owner";
const STRANGER = "session-stranger";

function createBackend() {
  return convexTest(schema, modules);
}

type Backend = ReturnType<typeof createBackend>;

const ANALYSIS: ImageAnalysis = {
  regions: { text: [{ x: 0.1, y: 0.1, width: 0.5, height: 0.1 }], faces: [], logo: [], subject: [] },
  focalPoint: { x: 0.4, y: 0.5 },
  width: 1600,
  height: 900,
  isPhoto: true,
  palette: [
    { hex: "#ffd60a", share: 0.6 },
    { hex: "#1f3d2b", share: 0.3 },
  ],
  isAnimated: false,
  description: "green squeeze bottle on a yellow counter",
  analysisVersion: IMAGE_ANALYSIS_VERSION,
};

async function registerAsset(t: Backend, sessionId: string): Promise<{ assetId: Id<"assets">; url: string }> {
  const storageId = await t.run(async (ctx) => ctx.storage.store(new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" })));
  return await t.mutation(api.assets.register, { sessionId, storageId, kind: "scraped", name: "Banner" });
}

async function seedKit(t: Backend, { sessionId, url }: { sessionId: string; url: string }): Promise<Id<"brandKits">> {
  return await t.run(async (ctx) => {
    const nowMs = Date.now();
    return await ctx.db.insert("brandKits", {
      sessionId,
      name: "Rancho",
      fonts: { heading: "Arial", body: "Arial" },
      sourceImages: [
        { url, alt: "Beans", width: 1600, height: 900 },
        { url: "https://cdn.test/other.jpg" },
      ],
      revision: 3,
      variations: [],
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });
  });
}

describe("imageRegions", () => {
  it("lists only the caller's own images, unanalysed first", async () => {
    const t = createBackend();
    const { url } = await registerAsset(t, OWNER);
    const states = await t.query(api.imageRegions.listAnalysisState, {
      sessionId: OWNER,
      urls: [url, "https://evil.test/someone-elses.jpg"],
    });
    expect(states).toEqual([{ url, analysis: null }]);
    expect(await t.query(api.imageRegions.listAnalysisState, { sessionId: STRANGER, urls: [url] })).toEqual([]);
  });

  it("stores one analysis on the library row and the kit image of the same file, without a kit revision", async () => {
    const t = createBackend();
    const { assetId, url } = await registerAsset(t, OWNER);
    const kitId = await seedKit(t, { sessionId: OWNER, url });
    const { updatedCount } = await t.mutation(api.imageRegions.saveImageAnalysis, { sessionId: OWNER, url, analysis: ANALYSIS });
    expect(updatedCount).toBe(2);
    const [asset, kit] = await t.run(async (ctx) => [await ctx.db.get(assetId), await ctx.db.get(kitId)] as const);
    expect(asset?.regions).toEqual(ANALYSIS.regions);
    expect(asset?.isPhoto).toBe(true);
    expect(kit?.sourceImages?.[0]?.regions).toEqual(ANALYSIS.regions);
    expect(kit?.sourceImages?.[0]?.alt).toBe("Beans");
    expect(kit?.sourceImages?.[1]?.regions).toBeUndefined();
    expect(kit?.revision).toBe(3);
    expect(await t.query(api.imageRegions.listAnalysisState, { sessionId: OWNER, urls: [url] })).toEqual([
      { url, analysis: ANALYSIS },
    ]);
  });

  it("never writes to another owner's rows", async () => {
    const t = createBackend();
    const { assetId, url } = await registerAsset(t, OWNER);
    const { updatedCount } = await t.mutation(api.imageRegions.saveImageAnalysis, { sessionId: STRANGER, url, analysis: ANALYSIS });
    expect(updatedCount).toBe(0);
    expect((await t.run(async (ctx) => ctx.db.get(assetId)))?.regions).toBeUndefined();
  });

  it("holds stored boxes inside the image", async () => {
    const t = createBackend();
    const { assetId, url } = await registerAsset(t, OWNER);
    await t.mutation(api.imageRegions.saveImageAnalysis, {
      sessionId: OWNER,
      url,
      analysis: { ...ANALYSIS, regions: { ...ANALYSIS.regions, faces: [{ x: 0.9, y: -0.2, width: 0.5, height: 0.5 }, { x: 2, y: 2, width: 1, height: 1 }] } },
    });
    const asset = await t.run(async (ctx) => ctx.db.get(assetId));
    expect(asset?.regions?.faces).toEqual([{ x: 0.9, y: 0, width: expect.closeTo(0.1, 5), height: 0.5 }]);
  });

  it("stores the palette, animated flag and description on the library row and the kit image", async () => {
    const t = createBackend();
    const { assetId, url } = await registerAsset(t, OWNER);
    const kitId = await seedKit(t, { sessionId: OWNER, url });
    await t.mutation(api.imageRegions.saveImageAnalysis, {
      sessionId: OWNER,
      url,
      analysis: { ...ANALYSIS, palette: [{ hex: "#FFD60A", share: 1.4 }, { hex: "yellow", share: 0.2 }], description: `  ${"a".repeat(300)}  ` },
    });
    const asset = await t.run(async (ctx) => ctx.db.get(assetId));
    expect(asset?.palette).toEqual([{ hex: "#ffd60a", share: 1 }]);
    expect(asset?.isAnimated).toBe(false);
    expect(asset?.description).toHaveLength(200);
    const kit = await t.run(async (ctx) => ctx.db.get(kitId));
    expect(kit?.sourceImages?.[0]?.palette).toEqual([{ hex: "#ffd60a", share: 1 }]);
  });

  it("finds an analysis a sibling row already holds, so a re-scraped kit copies it", async () => {
    const t = createBackend();
    const { url } = await registerAsset(t, OWNER);
    await t.mutation(api.imageRegions.saveImageAnalysis, { sessionId: OWNER, url, analysis: ANALYSIS });
    await seedKit(t, { sessionId: OWNER, url });
    expect(await t.query(api.imageRegions.listAnalysisState, { sessionId: OWNER, urls: [url] })).toEqual([{ url, analysis: null }]);
    expect(await t.query(api.imageRegions.findExistingAnalysis, { sessionId: OWNER, url })).toEqual(ANALYSIS);
  });

  it("returns analysed rows from the library listing", async () => {
    const t = createBackend();
    const { url } = await registerAsset(t, OWNER);
    await t.mutation(api.imageRegions.saveImageAnalysis, { sessionId: OWNER, url, analysis: ANALYSIS });
    const [row] = await t.query(api.assets.listForSession, { sessionId: OWNER });
    expect(row?.analysisVersion).toBe(IMAGE_ANALYSIS_VERSION);
  });

  it("still serves the kit once its images carry an analysis", async () => {
    const t = createBackend();
    const { url } = await registerAsset(t, OWNER);
    await seedKit(t, { sessionId: OWNER, url });
    await t.mutation(api.imageRegions.saveImageAnalysis, { sessionId: OWNER, url, analysis: ANALYSIS });
    const kit = await t.query(api.brandKits.getActiveBrandKit, { sessionId: OWNER });
    expect(kit?.sourceImages?.[0]?.focalPoint).toEqual(ANALYSIS.focalPoint);
  });
});
