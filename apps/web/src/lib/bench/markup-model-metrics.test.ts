import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/content-ingestion/ingest-page", () => ({ readWebPage: async () => ({}), ingestPage: async () => ({}) }));

import {
  checkMarkupModelBudgets,
  countScriptedToolSetChanges,
  countToolSetChanges,
  summarizeCaching,
  tightenMarkupModelBudgets,
} from "./markup-model-metrics";
import type { ModelConversation } from "./markup-model-turns";

describe("summarizeCaching", () => {
  test("weights the cached share by tokens and counts calls that hit the cache", () => {
    const summary = summarizeCaching([
      { inputTokens: 10_000, cachedTokens: 6_000 },
      { inputTokens: 5_000, cachedTokens: 0 },
      { inputTokens: 5_000, cachedTokens: 2_000 },
    ]);
    expect(summary.cachedShare).toBeCloseTo(0.4);
    expect(summary.meanCachedTokensPerCall).toBeCloseTo(8_000 / 3);
    expect(summary.meanUncachedTokensPerCall).toBeCloseTo(12_000 / 3);
    expect(summary.callsWithCacheHitShare).toBeCloseTo(2 / 3);
  });

  test("reports zero for no calls instead of dividing by zero", () => {
    expect(summarizeCaching([])).toEqual({
      cachedShare: 0,
      meanCachedTokensPerCall: 0,
      meanUncachedTokensPerCall: 0,
      callsWithCacheHitShare: 0,
    });
  });
});

describe("countToolSetChanges", () => {
  test("counts a request whose declared tools differ from the request before in the same conversation", () => {
    expect(
      countToolSetChanges([
        { conversation: "a", toolSetKey: "edit,undo" },
        { conversation: "a", toolSetKey: "edit,undo" },
        { conversation: "a", toolSetKey: "edit,undo,rebuildEmail" },
        { conversation: "b", toolSetKey: "edit" },
        { conversation: "b", toolSetKey: "edit,undo" },
      ]),
    ).toBe(2);
  });
});

describe("countScriptedToolSetChanges", () => {
  function conversationOf(name: string, messages: readonly string[]): ModelConversation {
    return {
      name,
      doc: {} as ModelConversation["doc"],
      brand: null,
      seedHistory: [],
      turns: messages.map((user, index) => ({ id: `${name}-${index}`, user, check: () => null })),
    };
  }

  test("counts a turn whose routed tools differ from the turn before, never across conversations", () => {
    const conversations = [
      conversationOf("a", ["Make the headline shorter", "Generate an image of a latte for the hero", "Make it bolder"]),
      conversationOf("b", ["Generate a photo of beans", "Make the button red"]),
    ];
    expect(countScriptedToolSetChanges(conversations)).toBe(3);
  });
});

describe("markup model ratchet", () => {
  const budgets = { minCachedShare: 0.5, maxCallsPerEdit: 2, minEditSuccessRate: 0.85 };

  test("passes within the noise margin and fails past it, naming the metric", () => {
    expect(checkMarkupModelBudgets({ cachedShare: 0.47, callsPerEdit: 2.2, editSuccessRate: 0.82 }, budgets)).toEqual([]);
    const failures = checkMarkupModelBudgets({ cachedShare: 0.3, callsPerEdit: 2.6, editSuccessRate: 0.7 }, budgets);
    expect(failures.map((failure) => failure.key)).toEqual(["minCachedShare", "maxCallsPerEdit", "minEditSuccessRate"]);
  });

  test("tightening only ever moves a budget toward better", () => {
    expect(tightenMarkupModelBudgets({ cachedShare: 0.6, callsPerEdit: 2.5, editSuccessRate: 0.9 }, budgets)).toEqual({
      minCachedShare: 0.6,
      maxCallsPerEdit: 2,
      minEditSuccessRate: 0.9,
    });
  });
});
