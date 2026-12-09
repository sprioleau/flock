import { describe, expect, it, vi } from "vitest";
import {
  createLayersPreferences,
  getCollapsedLayersStorageKey,
  parseCollapsedLayerIds,
  type LayersStorage,
} from "./layers-preferences";

function createMemoryStorage(): LayersStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

const throwingStorage: LayersStorage = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
};

describe("layers preferences", () => {
  it("remembers collapsed rows per draft across a fresh load", () => {
    const storage = createMemoryStorage();
    createLayersPreferences(() => storage).writeCollapsed({ documentId: "doc_a", ids: new Set(["s1", "r2"]) });

    const reloaded = createLayersPreferences(() => storage);
    expect(parseCollapsedLayerIds(reloaded.readCollapsedRaw("doc_a"))).toEqual(new Set(["s1", "r2"]));
    expect(parseCollapsedLayerIds(reloaded.readCollapsedRaw("doc_b"))).toEqual(new Set());
    expect(storage.values.has(getCollapsedLayersStorageKey("doc_a"))).toBe(true);
  });

  it("keeps working for the visit when storage throws", () => {
    const preferences = createLayersPreferences(() => throwingStorage);
    expect(preferences.readCollapsedRaw("doc_a")).toBeNull();
    expect(preferences.readIsFollowingSelection()).toBe(true);

    preferences.writeCollapsed({ documentId: "doc_a", ids: ["s1"] });
    preferences.writeIsFollowingSelection(false);
    expect(parseCollapsedLayerIds(preferences.readCollapsedRaw("doc_a"))).toEqual(new Set(["s1"]));
    expect(preferences.readIsFollowingSelection()).toBe(false);
  });

  it("follows the selection until it is turned off, and remembers that", () => {
    const storage = createMemoryStorage();
    expect(createLayersPreferences(() => storage).readIsFollowingSelection()).toBe(true);
    createLayersPreferences(() => storage).writeIsFollowingSelection(false);
    expect(createLayersPreferences(() => storage).readIsFollowingSelection()).toBe(false);
  });

  it("tells subscribers about writes and returns a stable snapshot between them", () => {
    const preferences = createLayersPreferences(() => createMemoryStorage());
    const listener = vi.fn();
    const unsubscribe = preferences.subscribe(listener);
    preferences.writeCollapsed({ documentId: "doc_a", ids: ["s1"] });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(preferences.readCollapsedRaw("doc_a")).toBe(preferences.readCollapsedRaw("doc_a"));
    unsubscribe();
    preferences.writeIsFollowingSelection(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("ignores writes without a draft and treats unreadable stored data as nothing collapsed", () => {
    const storage = createMemoryStorage();
    createLayersPreferences(() => storage).writeCollapsed({ documentId: null, ids: ["s1"] });
    expect(storage.values.size).toBe(0);
    expect(parseCollapsedLayerIds("{not json")).toEqual(new Set());
    expect(parseCollapsedLayerIds('{"s1":true}')).toEqual(new Set());
    expect(parseCollapsedLayerIds('["s1", 4]')).toEqual(new Set(["s1"]));
  });
});
