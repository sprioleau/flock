import { getFunctionName, type FunctionReference } from "convex/server";
import type { OptimisticLocalStore } from "convex/browser";
import { describe, expect, it } from "vitest";
import { api } from "@convex/_generated/api";
import { applyBrandKitRename } from "./BrandKitPanel";

/*
  A stand-in for Convex's local query store, holding the loaded results of
  each query by name and args, so the optimistic rename can be checked
  across every place a kit's name is read from.
*/
function createLocalStore(entries: Array<{ query: FunctionReference<"query">; args: object; value: unknown }>) {
  const store = entries.map((entry) => ({ ...entry, name: getFunctionName(entry.query) }));
  const localStore = {
    getQuery: () => undefined,
    getAllQueries: (query: FunctionReference<"query">) =>
      store
        .filter((entry) => entry.name === getFunctionName(query))
        .map((entry) => ({ args: entry.args, value: entry.value })),
    setQuery: (...[query, args, value]: [FunctionReference<"query">, object, unknown]) => {
      const entry = store.find(
        (candidate) =>
          candidate.name === getFunctionName(query) &&
          JSON.stringify(candidate.args) === JSON.stringify(args),
      );
      if (entry !== undefined) {
        entry.value = value;
      }
    },
  } as unknown as OptimisticLocalStore;
  return {
    localStore,
    read: (query: FunctionReference<"query">) =>
      store.find((entry) => entry.name === getFunctionName(query))?.value,
    readAll: (query: FunctionReference<"query">) =>
      store.filter((entry) => entry.name === getFunctionName(query)).map((entry) => entry.value),
  };
}

const activeKit = { kitId: "kit-active", name: "Flock", isStarterKit: true, colors: [] };
const otherKit = { kitId: "kit-other", name: "Acme", colors: [] };

describe("applyBrandKitRename", () => {
  it("renames the active kit everywhere it is read and drops its starter badge", () => {
    const { localStore, read, readAll } = createLocalStore([
      { query: api.brandKits.getActiveBrandKit, args: { sessionId: "s" }, value: activeKit },
      {
        query: api.brandKits.listBrandKits,
        args: { sessionId: "s" },
        value: [
          { kitId: "kit-active", name: "Flock", isStarterKit: true, isActive: true },
          { kitId: "kit-other", name: "Acme", isStarterKit: false, isActive: false },
        ],
      },
      {
        query: api.brandKits.getBrandKitForCanvas,
        args: { canvasId: "canvas-a" },
        value: { kitId: "kit-active", source: "binding", kit: activeKit },
      },
      {
        query: api.brandKits.getBrandKitForCanvas,
        args: { canvasId: "canvas-b" },
        value: { kitId: "kit-other", source: "binding", kit: otherKit },
      },
    ]);

    applyBrandKitRename(localStore, "Northwind");

    expect(read(api.brandKits.getActiveBrandKit)).toEqual({
      kitId: "kit-active",
      name: "Northwind",
      colors: [],
    });
    expect(read(api.brandKits.listBrandKits)).toEqual([
      { kitId: "kit-active", name: "Northwind", isStarterKit: false, isActive: true },
      { kitId: "kit-other", name: "Acme", isStarterKit: false, isActive: false },
    ]);
    expect(readAll(api.brandKits.getBrandKitForCanvas)).toEqual([
      { kitId: "kit-active", source: "binding", kit: { kitId: "kit-active", name: "Northwind", colors: [] } },
      { kitId: "kit-other", source: "binding", kit: otherKit },
    ]);
  });

  it("leaves a session with no saved kit alone", () => {
    const { localStore, read } = createLocalStore([
      { query: api.brandKits.getActiveBrandKit, args: { sessionId: "s" }, value: null },
    ]);

    applyBrandKitRename(localStore, "Northwind");

    expect(read(api.brandKits.getActiveBrandKit)).toBeNull();
  });
});
