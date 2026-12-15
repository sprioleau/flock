import { beforeEach, describe, expect, it, vi } from "vitest";
import { IMAGE_ANALYSIS_VERSION, type ImageAnalysis } from "@convex/model/imageRegions";
import {
  analyzeAndStoreImageRegions,
  FAILURE_RETRY_MS,
  MAX_ANALYSES_PER_REQUEST,
  resetImageRegionsMemo,
  type ImageRegionsStore,
} from "./store-image-regions";

const ANALYSIS: ImageAnalysis = {
  regions: { text: [], faces: [], logo: [], subject: [] },
  width: 10,
  height: 10,
  analysisVersion: IMAGE_ANALYSIS_VERSION,
};

function createStore({
  states,
  existing = new Map(),
}: {
  states: { url: string; analysis: ImageAnalysis | null }[];
  existing?: Map<string, ImageAnalysis>;
}) {
  const saved: { url: string; analysis: ImageAnalysis }[] = [];
  const store: ImageRegionsStore = {
    listAnalysisState: vi.fn(async (urls: string[]) => states.filter((state) => urls.includes(state.url))),
    findExistingAnalysis: vi.fn(async (url: string) => existing.get(url) ?? null),
    saveImageAnalysis: vi.fn(async (args: { url: string; analysis: ImageAnalysis }) => {
      saved.push(args);
    }),
  };
  return { store, saved };
}

const ALLOW = async () => ({ isAllowed: true });

beforeEach(() => {
  resetImageRegionsMemo();
});

describe("analyzeAndStoreImageRegions", () => {
  it("analyses only the caller's images that have no analysis yet", async () => {
    const { store, saved } = createStore({
      states: [
        { url: "https://a.test/1", analysis: null },
        { url: "https://a.test/2", analysis: ANALYSIS },
      ],
    });
    const analyze = vi.fn(async () => ANALYSIS);
    const result = await analyzeAndStoreImageRegions({
      urls: ["https://a.test/1", "https://a.test/2", "https://not-theirs.test/3"],
      sessionId: "s",
      store,
      analyze,
      reserve: ALLOW,
    });
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(analyze).toHaveBeenCalledWith({ url: "https://a.test/1", sessionId: "s" });
    expect(saved.map((entry) => entry.url)).toEqual(["https://a.test/1"]);
    expect(result.analyzedCount).toBe(1);
  });

  it("copies an analysis another row of the same file holds instead of paying again", async () => {
    const { store, saved } = createStore({
      states: [{ url: "https://a.test/1", analysis: null }],
      existing: new Map([["https://a.test/1", ANALYSIS]]),
    });
    const analyze = vi.fn(async () => ANALYSIS);
    const result = await analyzeAndStoreImageRegions({ urls: ["https://a.test/1"], sessionId: "s", store, analyze, reserve: ALLOW });
    expect(analyze).not.toHaveBeenCalled();
    expect(saved).toHaveLength(1);
    expect(result.copiedCount).toBe(1);
  });

  it("caps model calls per request and stops when the shared budget says no", async () => {
    const urls = Array.from({ length: MAX_ANALYSES_PER_REQUEST + 2 }, (_, index) => `https://a.test/${index}`);
    const { store } = createStore({ states: urls.map((url) => ({ url, analysis: null })) });
    const analyze = vi.fn(async () => ANALYSIS);
    const capped = await analyzeAndStoreImageRegions({ urls, sessionId: "s", store, analyze, reserve: ALLOW });
    expect(analyze).toHaveBeenCalledTimes(MAX_ANALYSES_PER_REQUEST);
    expect(capped.skippedCount).toBe(2);

    resetImageRegionsMemo();
    const denied = vi.fn(async () => ANALYSIS);
    await analyzeAndStoreImageRegions({ urls, sessionId: "s", store, analyze: denied, reserve: async () => ({ isAllowed: false }) });
    expect(denied).not.toHaveBeenCalled();
  });

  it("does not retry a failed image until the retry window passes, and stores nothing for it", async () => {
    const { store, saved } = createStore({ states: [{ url: "https://a.test/1", analysis: null }] });
    const analyze = vi.fn(async () => null);
    await analyzeAndStoreImageRegions({ urls: ["https://a.test/1"], sessionId: "s", store, analyze, reserve: ALLOW, nowMs: 0 });
    await analyzeAndStoreImageRegions({ urls: ["https://a.test/1"], sessionId: "s", store, analyze, reserve: ALLOW, nowMs: 1000 });
    expect(analyze).toHaveBeenCalledTimes(1);
    await analyzeAndStoreImageRegions({
      urls: ["https://a.test/1"],
      sessionId: "s",
      store,
      analyze,
      reserve: ALLOW,
      nowMs: FAILURE_RETRY_MS + 1,
    });
    expect(analyze).toHaveBeenCalledTimes(2);
    expect(saved).toEqual([]);
  });

  it("does nothing when the backend has no imageRegions functions yet", async () => {
    const analyze = vi.fn(async () => ANALYSIS);
    const store: ImageRegionsStore = {
      listAnalysisState: async () => {
        throw new Error("Could not find public function for 'imageRegions:listAnalysisState'");
      },
      findExistingAnalysis: async () => null,
      saveImageAnalysis: async () => undefined,
    };
    const result = await analyzeAndStoreImageRegions({ urls: ["https://a.test/1"], sessionId: "s", store, analyze, reserve: ALLOW });
    expect(result).toEqual({ analyzedCount: 0, copiedCount: 0, skippedCount: 0 });
    expect(analyze).not.toHaveBeenCalled();
  });
});
