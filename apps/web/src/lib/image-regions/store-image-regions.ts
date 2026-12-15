import "server-only";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import type { ImageAnalysis } from "@convex/model/imageRegions";
import { reserveModelBudget } from "@/lib/model-budget";
import { logRecord } from "@/lib/observability/log";
import { analyzeImageRegions } from "./analyze-image-regions";

/*
  Analyse the caller's images that have no safe zone yet and store what
  was found. One seam for every trigger: the upload, generation and scrape
  paths after they register an image, and the editor's lazy request for
  older images the first time a crop is considered.

  - Convex decides which addresses need it (listAnalysisState only returns
    the caller's own), so nothing outside their library is ever analysed.
  - A file analysed elsewhere (its library row, when the kit holds the same
    file) is copied, not analysed again.
  - At most MAX_ANALYSES_PER_REQUEST model calls per request, each reserving
    from the shared model budget at agent priority, so analysis yields to
    chat when the free-tier quota is tight.
  - An address that failed is not retried by this instance for
    FAILURE_RETRY_MS, and an address being analysed is not started twice.
  - Every failure is quiet: nothing stored, nothing thrown.

  The Convex calls arrive as functions so the route can pass the caller's
  authenticated client and the tests a fake.
*/

export const MAX_ANALYSES_PER_REQUEST = 4;
export const FAILURE_RETRY_MS = 60 * 60 * 1000;

const failedAtMs = new Map<string, number>();
const inFlight = new Set<string>();

type ConvexQueryCall = <Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query>,
) => Promise<FunctionReturnType<Query>>;
type ConvexMutationCall = <Mutation extends FunctionReference<"mutation">>(
  mutation: Mutation,
  args: FunctionArgs<Mutation>,
) => Promise<FunctionReturnType<Mutation>>;

export interface ImageRegionsStore {
  listAnalysisState: (urls: string[]) => Promise<{ url: string; analysis: ImageAnalysis | null }[]>;
  findExistingAnalysis: (url: string) => Promise<ImageAnalysis | null>;
  saveImageAnalysis: (args: { url: string; analysis: ImageAnalysis }) => Promise<unknown>;
}

export interface AnalyzeAndStoreResult {
  analyzedCount: number;
  copiedCount: number;
  skippedCount: number;
}

export function resetImageRegionsMemo(): void {
  failedAtMs.clear();
  inFlight.clear();
}

export async function analyzeAndStoreImageRegions({
  urls,
  sessionId,
  store,
  analyze = analyzeImageRegions,
  reserve = () => reserveModelBudget({ priority: "agent" }),
  nowMs = Date.now(),
  maxAnalyses = MAX_ANALYSES_PER_REQUEST,
}: {
  urls: readonly string[];
  sessionId: string;
  store: ImageRegionsStore;
  analyze?: typeof analyzeImageRegions;
  reserve?: () => Promise<{ isAllowed: boolean }>;
  nowMs?: number;
  maxAnalyses?: number;
}): Promise<AnalyzeAndStoreResult> {
  const result: AnalyzeAndStoreResult = { analyzedCount: 0, copiedCount: 0, skippedCount: 0 };
  const candidates = [...new Set(urls)].filter((url) => {
    const failedAt = failedAtMs.get(url);
    return !inFlight.has(url) && (failedAt === undefined || nowMs - failedAt > FAILURE_RETRY_MS);
  });
  if (candidates.length === 0) return result;
  let states: { url: string; analysis: ImageAnalysis | null }[];
  try {
    states = await store.listAnalysisState(candidates);
  } catch (error) {
    /*
      An older backend without imageRegions, or Convex unreachable: the
      images simply stay unanalysed.
    */
    logRecord({ tag: "flock.imageRegions.unavailable", message: error instanceof Error ? error.message.slice(0, 200) : String(error) });
    return result;
  }
  const missing = states.filter((state) => state.analysis === null).map((state) => state.url);
  for (const url of missing) {
    inFlight.add(url);
    try {
      const existing = await store.findExistingAnalysis(url);
      if (existing !== null) {
        await store.saveImageAnalysis({ url, analysis: existing });
        result.copiedCount += 1;
        continue;
      }
      if (result.analyzedCount >= maxAnalyses) {
        result.skippedCount += 1;
        continue;
      }
      const decision = await reserve();
      if (!decision.isAllowed) {
        result.skippedCount += 1;
        continue;
      }
      const analysis = await analyze({ url, sessionId });
      if (analysis === null) {
        failedAtMs.set(url, nowMs);
        continue;
      }
      await store.saveImageAnalysis({ url, analysis });
      result.analyzedCount += 1;
    } catch (error) {
      failedAtMs.set(url, nowMs);
      logRecord({ tag: "flock.imageRegions.failed", message: error instanceof Error ? error.message.slice(0, 200) : String(error) });
    } finally {
      inFlight.delete(url);
    }
  }
  return result;
}

/*
  The store over a Convex client: the caller's authenticated client in a
  route, so the functions see the caller as the owner.
*/
export function createImageRegionsStore({
  sessionId,
  query,
  mutation,
}: {
  sessionId: string;
  query: ConvexQueryCall;
  mutation: ConvexMutationCall;
}): ImageRegionsStore {
  return {
    listAnalysisState: (urls) => query(api.imageRegions.listAnalysisState, { sessionId, urls }),
    findExistingAnalysis: (url) => query(api.imageRegions.findExistingAnalysis, { sessionId, url }),
    saveImageAnalysis: ({ url, analysis }) => mutation(api.imageRegions.saveImageAnalysis, { sessionId, url, analysis }),
  };
}
