import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "@convex/_generated/dataModel";
import {
  buildSuggestionPins,
  getDisplayedInboxCount,
  groupSuggestionsByAgent,
  stackPinTops,
  useSuggestionInboxStore,
  type InboxSuggestion,
} from "./suggestion-inbox-store";

const DOC_A = "doc-a" as Id<"documents">;
const DOC_B = "doc-b" as Id<"documents">;

function makeItem(overrides: Partial<InboxSuggestion> & { id: string }): InboxSuggestion {
  return {
    personaSlug: "maya",
    personaName: "Maya",
    personaColor: "#e11d48",
    title: `Title ${overrides.id}`,
    description: "Description",
    targetBlockIds: ["block-1"],
    canApply: true,
    createdAtMs: 0,
    ...overrides,
  };
}

const actions = { apply: vi.fn(), dismiss: vi.fn() };

function publish(documentId: Id<"documents"> | null, items: InboxSuggestion[]): void {
  useSuggestionInboxStore.getState().publish({ documentId, items, actions });
}

function displayedCount(): number {
  return getDisplayedInboxCount(useSuggestionInboxStore.getState());
}

/*
  The tab opens the document at OPENED_AT_MS. Anything created before that
  is backlog; anything after it is news.
*/
const OPENED_AT_MS = 10_000;
const FRESH_MS = OPENED_AT_MS + 5_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(OPENED_AT_MS);
  useSuggestionInboxStore.getState().reset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("suggestion inbox lifecycle", () => {
  it("treats what is already pending on load as backlog, with no hand-off", () => {
    publish(DOC_A, [makeItem({ id: "a" }), makeItem({ id: "b" })]);

    expect(useSuggestionInboxStore.getState().arrivals).toEqual([]);
    expect(displayedCount()).toBe(2);
  });

  it("does not animate backlog that is revealed after the first render", () => {
    publish(DOC_A, []);
    vi.setSystemTime(FRESH_MS);
    publish(DOC_A, [makeItem({ id: "a", createdAtMs: OPENED_AT_MS - 1_000 })]);

    expect(useSuggestionInboxStore.getState().arrivals).toEqual([]);
    expect(displayedCount()).toBe(1);
  });

  it("hands off the first suggestion on a document that opened with none", () => {
    publish(DOC_A, []);
    vi.setSystemTime(FRESH_MS);
    publish(DOC_A, [makeItem({ id: "a", createdAtMs: FRESH_MS })]);

    expect(useSuggestionInboxStore.getState().arrivals).toEqual([
      expect.objectContaining({ suggestionId: "a" }),
    ]);
    expect(displayedCount()).toBe(0);
  });

  it("holds the badge back until a new suggestion's hand-off lands", () => {
    publish(DOC_A, [makeItem({ id: "a" })]);
    publish(DOC_A, [
      makeItem({ id: "a" }),
      makeItem({ id: "b", personaSlug: "ravi", createdAtMs: FRESH_MS }),
    ]);

    expect(useSuggestionInboxStore.getState().arrivals).toEqual([
      expect.objectContaining({ suggestionId: "b", personaSlug: "ravi" }),
    ]);
    expect(displayedCount()).toBe(1);

    useSuggestionInboxStore.getState().completeArrival("b");
    expect(displayedCount()).toBe(2);
    expect(useSuggestionInboxStore.getState().announcement).toBe(
      "New suggestion from Maya: Title b",
    );
  });

  it("removes applied or dismissed suggestions and cancels their pending hand-off", () => {
    publish(DOC_A, [makeItem({ id: "a" })]);
    publish(DOC_A, [makeItem({ id: "a" }), makeItem({ id: "b", createdAtMs: FRESH_MS })]);
    expect(useSuggestionInboxStore.getState().arrivals).toHaveLength(1);
    publish(DOC_A, [makeItem({ id: "a" })]);

    const state = useSuggestionInboxStore.getState();
    expect(state.items.map((item) => item.id)).toEqual(["a"]);
    expect(state.arrivals).toEqual([]);
    expect(displayedCount()).toBe(1);
  });

  it("re-seeds without animation when the active document changes", () => {
    publish(DOC_A, [makeItem({ id: "a" })]);
    publish(DOC_B, [makeItem({ id: "x" }), makeItem({ id: "y" })]);

    expect(useSuggestionInboxStore.getState().arrivals).toEqual([]);
    expect(displayedCount()).toBe(2);
  });

  it("keeps the same items array when an equivalent set is republished", () => {
    publish(DOC_A, [makeItem({ id: "a" })]);
    const before = useSuggestionInboxStore.getState().items;
    publish(DOC_A, [makeItem({ id: "a" })]);

    expect(useSuggestionInboxStore.getState().items).toBe(before);
  });

  it("routes actions back to the publishing controller", () => {
    publish(DOC_A, [makeItem({ id: "a" })]);
    useSuggestionInboxStore.getState().actions.apply("a");
    useSuggestionInboxStore.getState().actions.dismiss("a");

    expect(actions.apply).toHaveBeenCalledWith("a");
    expect(actions.dismiss).toHaveBeenCalledWith("a");
  });
});

describe("agent flights", () => {
  function arrive(items: InboxSuggestion[]): void {
    publish(DOC_A, []);
    vi.setSystemTime(FRESH_MS);
    publish(DOC_A, items);
  }

  const target = { x: 860, y: 24 };

  it("lands everything the agent carries when it reaches the inbox, including late arrivals", () => {
    arrive([makeItem({ id: "a", createdAtMs: FRESH_MS })]);
    const store = useSuggestionInboxStore.getState();
    store.startFlight({ personaSlug: "maya", target });
    publish(DOC_A, [
      makeItem({ id: "a", createdAtMs: FRESH_MS }),
      makeItem({ id: "b", createdAtMs: FRESH_MS }),
      makeItem({ id: "c", personaSlug: "ravi", personaName: "Ravi", createdAtMs: FRESH_MS }),
    ]);
    expect(displayedCount()).toBe(0);

    useSuggestionInboxStore.getState().depositFlight("maya");

    const state = useSuggestionInboxStore.getState();
    expect(displayedCount()).toBe(2);
    expect(state.arrivals.map((arrival) => arrival.suggestionId)).toEqual(["c"]);
    expect(state.depositCount).toBe(1);
    expect(state.announcement).toBe("New suggestion from Maya: Title b");
  });

  it("keeps one trip per agent until it finishes", () => {
    arrive([makeItem({ id: "a", createdAtMs: FRESH_MS })]);
    const store = useSuggestionInboxStore.getState();
    store.startFlight({ personaSlug: "maya", target });
    store.startFlight({ personaSlug: "maya", target: { x: 0, y: 0 } });
    expect(useSuggestionInboxStore.getState().flights).toEqual([{ personaSlug: "maya", target }]);

    store.finishFlight("maya");
    expect(useSuggestionInboxStore.getState().flights).toEqual([]);
  });

  it("does not wiggle for a trip whose suggestions were dismissed on the way", () => {
    arrive([makeItem({ id: "a", createdAtMs: FRESH_MS })]);
    useSuggestionInboxStore.getState().startFlight({ personaSlug: "maya", target });
    publish(DOC_A, []);

    useSuggestionInboxStore.getState().depositFlight("maya");
    expect(useSuggestionInboxStore.getState().depositCount).toBe(0);
  });

  it("lands an agent's suggestions without a trip", () => {
    arrive([
      makeItem({ id: "a", createdAtMs: FRESH_MS }),
      makeItem({ id: "b", personaSlug: "ravi", createdAtMs: FRESH_MS }),
    ]);
    useSuggestionInboxStore.getState().landAgentArrivals("maya");

    const state = useSuggestionInboxStore.getState();
    expect(state.arrivals.map((arrival) => arrival.suggestionId)).toEqual(["b"]);
    expect(state.depositCount).toBe(0);
  });

  it("calls every trip off when the active document changes", () => {
    arrive([makeItem({ id: "a", createdAtMs: FRESH_MS })]);
    useSuggestionInboxStore.getState().startFlight({ personaSlug: "maya", target });
    publish(DOC_B, [makeItem({ id: "x" })]);

    expect(useSuggestionInboxStore.getState().flights).toEqual([]);
  });
});

describe("buildSuggestionPins", () => {
  it("pins each suggestion to its first target block that still exists", () => {
    const pins = buildSuggestionPins({
      items: [makeItem({ id: "a", targetBlockIds: ["gone", "hero"] })],
      hasBlock: (blockId) => blockId === "hero",
    });

    expect(pins).toEqual([expect.objectContaining({ blockId: "hero" })]);
  });

  it("stacks several suggestions on one block into one pin in the first agent's color", () => {
    const pins = buildSuggestionPins({
      items: [
        makeItem({ id: "a", personaColor: "#111111", targetBlockIds: ["hero"] }),
        makeItem({ id: "b", personaColor: "#222222", targetBlockIds: ["hero"] }),
      ],
      hasBlock: () => true,
    });

    expect(pins).toHaveLength(1);
    expect(pins[0]!.color).toBe("#111111");
    expect(pins[0]!.items.map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("leaves suggestions whose blocks are gone to the inbox only", () => {
    const pins = buildSuggestionPins({
      items: [makeItem({ id: "a", targetBlockIds: ["gone"] }), makeItem({ id: "b", targetBlockIds: [] })],
      hasBlock: () => false,
    });

    expect(pins).toEqual([]);
  });
});

describe("groupSuggestionsByAgent", () => {
  it("groups by agent in the order each agent first appears", () => {
    const groups = groupSuggestionsByAgent([
      makeItem({ id: "a", personaSlug: "maya", personaName: "Maya" }),
      makeItem({ id: "b", personaSlug: "ravi", personaName: "Ravi" }),
      makeItem({ id: "c", personaSlug: "maya", personaName: "Maya" }),
    ]);

    expect(groups.map((group) => [group.personaName, group.items.map((item) => item.id)])).toEqual([
      ["Maya", ["a", "c"]],
      ["Ravi", ["b"]],
    ]);
  });
});

describe("stackPinTops", () => {
  it("pushes overlapping pins down so none cover each other", () => {
    expect(stackPinTops({ tops: [100, 0, 105], minGap: 24 })).toEqual([100, 0, 124]);
  });

  it("leaves pins that already clear each other where their blocks are", () => {
    expect(stackPinTops({ tops: [0, 50, 200], minGap: 24 })).toEqual([0, 50, 200]);
  });
});

describe("outdated suggestions", () => {
  it("drops an outdated suggestion from every pending count and lists it as outdated", () => {
    publish(DOC_A, [makeItem({ id: "tone" }), makeItem({ id: "date", personaSlug: "date" })]);
    expect(displayedCount()).toBe(2);
    /*
      The controller found "date" stale after "tone" was applied: it is no
      longer a card (so no pin, no badge) and it is published as outdated.
    */
    useSuggestionInboxStore.getState().publish({
      documentId: DOC_A,
      items: [],
      outdatedIds: ["date"],
      actions,
    });
    const state = useSuggestionInboxStore.getState();
    expect(displayedCount()).toBe(0);
    expect(state.outdatedIds).toEqual(["date"]);
    expect(buildSuggestionPins({ items: state.items, hasBlock: () => true })).toEqual([]);
  });

  it("keeps the same outdatedIds array while unchanged and clears it on reset", () => {
    useSuggestionInboxStore.getState().publish({ documentId: DOC_A, items: [], outdatedIds: ["x"], actions });
    const first = useSuggestionInboxStore.getState().outdatedIds;
    useSuggestionInboxStore.getState().publish({ documentId: DOC_A, items: [], outdatedIds: ["x"], actions });
    expect(useSuggestionInboxStore.getState().outdatedIds).toBe(first);
    useSuggestionInboxStore.getState().reset();
    expect(useSuggestionInboxStore.getState().outdatedIds).toEqual([]);
  });
});
