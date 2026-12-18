import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { resolveOwnerId, resolveOwnerIdOrNull } from "./authIdentity";
import {
  IMAGE_ANALYSIS_VERSION,
  imageAnalysisValidator,
  normalizeImageAnalysis,
  type ImageAnalysis,
} from "./model/imageRegions";

/*
  Image safe zones: the read and write seams for the web app's analyser
  (apps/web/src/lib/image-regions). The analysis itself runs in the web app,
  which holds the model key; Convex stores what it found.

  An analysis belongs to a FILE, by its address: the asset row of that file
  and every brand kit source image pointing at it share one analysis, so a
  scraped image registered in the library and kept in the kit is analysed
  once.

  OWNERSHIP. Both functions only ever see the caller's own rows (resolved by
  resolveOwnerId, like assets.register). That is also the cost guard: the
  web app asks listAnalysisState which addresses need analysing, and an
  address the caller does not own is never returned, so nobody can spend
  model calls on arbitrary images.
*/

const MAX_URLS_PER_CALL = 24;

type AnalysisFields = Pick<Doc<"assets">, "regions" | "focalPoint" | "width" | "height" | "isPhoto" | "palette" | "isAnimated" | "description" | "analysisVersion">;

function readAnalysis(row: AnalysisFields): ImageAnalysis | null {
  if (
    row.regions === undefined ||
    row.width === undefined ||
    row.height === undefined ||
    row.analysisVersion === undefined ||
    row.analysisVersion < IMAGE_ANALYSIS_VERSION
  ) {
    return null;
  }
  return {
    regions: row.regions,
    ...(row.focalPoint === undefined ? {} : { focalPoint: row.focalPoint }),
    width: row.width,
    height: row.height,
    ...(row.isPhoto === undefined ? {} : { isPhoto: row.isPhoto }),
    ...(row.palette === undefined ? {} : { palette: row.palette }),
    ...(row.isAnimated === undefined ? {} : { isAnimated: row.isAnimated }),
    ...(row.description === undefined ? {} : { description: row.description }),
    analysisVersion: row.analysisVersion,
  };
}

async function loadOwnedRows(ctx: QueryCtx | MutationCtx, { ownerId, url }: { ownerId: string; url: string }) {
  const assets = (
    await ctx.db
      .query("assets")
      .withIndex("by_url", (q) => q.eq("url", url))
      .collect()
  ).filter((row) => row.sessionId === ownerId);
  const kits = (
    await ctx.db
      .query("brandKits")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", ownerId))
      .collect()
  ).filter((kit) => (kit.sourceImages ?? []).some((image) => image.url === url));
  return { assets, kits };
}

/*
  For each address the caller owns (a library image or a kit source image),
  its current analysis or null when it has none yet. Addresses the caller
  does not own are left out.
*/
export const listAnalysisState = query({
  args: { sessionId: v.string(), urls: v.array(v.string()) },
  returns: v.array(v.object({ url: v.string(), analysis: v.union(imageAnalysisValidator, v.null()) })),
  handler: async (ctx, args) => {
    const ownerId = await resolveOwnerIdOrNull(ctx, { claimedSessionId: args.sessionId });
    if (ownerId === null) {
      return [];
    }
    const states: { url: string; analysis: ImageAnalysis | null }[] = [];
    for (const url of [...new Set(args.urls)].slice(0, MAX_URLS_PER_CALL)) {
      const { assets, kits } = await loadOwnedRows(ctx, { ownerId, url });
      if (assets.length === 0 && kits.length === 0) {
        continue;
      }
      const kitImages = kits.flatMap((kit) => (kit.sourceImages ?? []).filter((image) => image.url === url));
      /*
        A file analysed on one row but not on another (a kit re-scraped onto
        an already analysed library file) reads as missing, so the web app
        stores it again; findExistingAnalysis lets it copy instead of paying
        for a new analysis.
      */
      const analyses = [...assets, ...kitImages].map((row) => readAnalysis(row));
      const isEverywhere = analyses.every((analysis) => analysis !== null);
      states.push({ url, analysis: isEverywhere ? (analyses[0] ?? null) : null });
    }
    return states;
  },
});

/*
  The analysis a sibling row already holds for this address, if any: lets
  the web app copy instead of re-analysing.
*/
export const findExistingAnalysis = query({
  args: { sessionId: v.string(), url: v.string() },
  returns: v.union(imageAnalysisValidator, v.null()),
  handler: async (ctx, args) => {
    const ownerId = await resolveOwnerIdOrNull(ctx, { claimedSessionId: args.sessionId });
    if (ownerId === null) {
      return null;
    }
    const { assets, kits } = await loadOwnedRows(ctx, { ownerId, url: args.url });
    const kitImages = kits.flatMap((kit) => (kit.sourceImages ?? []).filter((image) => image.url === args.url));
    return [...assets, ...kitImages].map((row) => readAnalysis(row)).find((found) => found !== null) ?? null;
  },
});

/*
  Store one analysis on every row of the caller's that shows this address.
  Does not bump a kit's revision: an analysis is not an edit, and drafts
  pointing at the kit are not out of date because of it.
*/
export const saveImageAnalysis = mutation({
  args: { sessionId: v.string(), url: v.string(), analysis: imageAnalysisValidator },
  returns: v.object({ updatedCount: v.number() }),
  handler: async (ctx, args) => {
    const ownerId = await resolveOwnerId(ctx, { claimedSessionId: args.sessionId });
    const analysis = normalizeImageAnalysis(args.analysis);
    const { assets, kits } = await loadOwnedRows(ctx, { ownerId, url: args.url });
    for (const row of assets) {
      await ctx.db.patch(row._id, {
        regions: analysis.regions,
        focalPoint: analysis.focalPoint,
        width: analysis.width,
        height: analysis.height,
        isPhoto: analysis.isPhoto,
        palette: analysis.palette,
        isAnimated: analysis.isAnimated,
        description: analysis.description,
        analysisVersion: analysis.analysisVersion,
      });
    }
    let kitImageCount = 0;
    for (const kit of kits) {
      const sourceImages = (kit.sourceImages ?? []).map((image) => {
        if (image.url !== args.url) {
          return image;
        }
        kitImageCount += 1;
        return {
          ...image,
          regions: analysis.regions,
          ...(analysis.focalPoint === undefined ? {} : { focalPoint: analysis.focalPoint }),
          width: image.width ?? analysis.width,
          height: image.height ?? analysis.height,
          ...(analysis.isPhoto === undefined ? {} : { isPhoto: analysis.isPhoto }),
          ...(analysis.palette === undefined ? {} : { palette: analysis.palette }),
          ...(analysis.isAnimated === undefined ? {} : { isAnimated: analysis.isAnimated }),
          ...(analysis.description === undefined ? {} : { description: analysis.description }),
          analysisVersion: analysis.analysisVersion,
        };
      });
      await ctx.db.patch(kit._id, { sourceImages });
    }
    return { updatedCount: assets.length + kitImageCount };
  },
});
