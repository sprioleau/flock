"use client";

import { useEffect, useRef } from "react";
import { useQuery } from "convex/react";
import { create } from "zustand";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useEditorStore } from "@/lib/editor-store";
import type { PersonaAdvisorsController } from "@/lib/personas/use-persona-advisors";

/*
  The agents' pending suggestions, carried from the ONE persona controller
  (mounted in ChatPanel) to the two places they now live (owner decision
  "C: Pins plus inbox", 8 Dec 2026):

  - a pin on the canvas edge beside the block each suggestion is about, and
  - one Suggestions inbox in the editor toolbar.

  Same bridge shape as suggestion-surface-store: this store decides nothing.
  It republishes what the controller already decided (staleness, dismissals,
  the dwell gate) and every action calls straight back into that controller,
  so the pin, the inbox and the controller can never disagree. Applied and
  dismissed suggestions leave the controller's pending set and therefore
  leave both surfaces in the same render.

  ARRIVALS. A suggestion CREATED after this tab opened the document is an
  "arrival": the toolbar plays the hand-off (the agent's cursor flies to the
  inbox, the button wiggles, the badge ticks up). Anything created before
  that is backlog, not news, so it never animates, even when the dwell gate
  or a slow query reveals it a moment after the first render.
*/

/*
  One pending suggestion, reduced to what the pin and inbox render.
*/
export interface InboxSuggestion {
  id: string;
  personaSlug: string;
  personaName: string;
  personaColor: string;
  title: string;
  description: string;
  targetBlockIds: string[];
  /*
    False for informational findings (no ops): Apply is not offered.
  */
  canApply: boolean;
  /*
    Server-stamped creation time; decides arrival versus backlog.
  */
  createdAtMs: number;
}

export interface InboxArrival {
  suggestionId: string;
  personaSlug: string;
  personaColor: string;
  targetBlockIds: string[];
}

interface SuggestionInboxActions {
  apply: (suggestionId: string) => void;
  dismiss: (suggestionId: string) => void;
}

interface SuggestionInboxState {
  documentId: Id<"documents"> | null;
  items: InboxSuggestion[];
  /*
    Arrivals whose hand-off has not finished. The badge shows
    items.length minus these, so it ticks up as each one lands.
  */
  arrivals: InboxArrival[];
  /*
    When this tab first published for the current document; null before.
  */
  openedAtMs: number | null;
  /*
    What the toolbar's live region last said ("New suggestion from ...").
  */
  announcement: string;
  actions: SuggestionInboxActions;
  publish: (input: {
    documentId: Id<"documents"> | null;
    items: InboxSuggestion[];
    actions: SuggestionInboxActions;
  }) => void;
  completeArrival: (suggestionId: string) => void;
  reset: () => void;
}

const NO_ACTIONS: SuggestionInboxActions = { apply: () => {}, dismiss: () => {} };

/*
  The ids in `next` that were not in `previous`, in `next` order.
*/
export function getNewSuggestionIds({
  previousIds,
  nextIds,
}: {
  previousIds: readonly string[];
  nextIds: readonly string[];
}): string[] {
  const previous = new Set(previousIds);
  return nextIds.filter((id) => !previous.has(id));
}

/*
  The next store state for one publish. Pure so the whole lifecycle (seed
  without animation, arrivals on news, departures cancelling a pending
  hand-off, a document switch re-seeding) is testable without React.
*/
type InboxPublishState = Pick<
  SuggestionInboxState,
  "documentId" | "items" | "arrivals" | "openedAtMs"
>;

export function reduceInboxPublish({
  state,
  documentId,
  items,
  nowMs,
}: {
  state: InboxPublishState;
  documentId: Id<"documents"> | null;
  items: InboxSuggestion[];
  nowMs: number;
}): InboxPublishState {
  /*
    A new document (or the very first publish) starts a fresh clock: what
    it already holds was created before now and so is backlog.
  */
  const isSameDocument = state.documentId === documentId && state.openedAtMs !== null;
  const openedAtMs = isSameDocument && state.openedAtMs !== null ? state.openedAtMs : nowMs;
  const newIds = new Set(
    getNewSuggestionIds({
      previousIds: isSameDocument ? state.items.map((item) => item.id) : [],
      nextIds: items.filter((item) => item.createdAtMs >= openedAtMs).map((item) => item.id),
    }),
  );
  const liveIds = new Set(items.map((item) => item.id));
  const newArrivals: InboxArrival[] = items
    .filter((item) => newIds.has(item.id))
    .map((item) => ({
      suggestionId: item.id,
      personaSlug: item.personaSlug,
      personaColor: item.personaColor,
      targetBlockIds: item.targetBlockIds,
    }));
  return {
    documentId,
    items,
    /*
      A suggestion that left before its hand-off finished takes the
      hand-off with it (it would otherwise land on a count it is not in).
    */
    arrivals: [
      ...(isSameDocument ? state.arrivals : []).filter((arrival) =>
        liveIds.has(arrival.suggestionId),
      ),
      ...newArrivals,
    ],
    openedAtMs,
  };
}

/*
  The count the badge shows: landed suggestions only.
*/
export function getDisplayedInboxCount({
  items,
  arrivals,
}: Pick<SuggestionInboxState, "items" | "arrivals">): number {
  return Math.max(0, items.length - arrivals.length);
}

function areInboxItemsEquivalent(a: InboxSuggestion[], b: InboxSuggestion[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every((item, index) => {
    const other = b[index]!;
    return (
      item.id === other.id &&
      item.title === other.title &&
      item.description === other.description &&
      item.personaColor === other.personaColor &&
      item.canApply === other.canApply &&
      item.createdAtMs === other.createdAtMs &&
      item.targetBlockIds.join("|") === other.targetBlockIds.join("|")
    );
  });
}

export const useSuggestionInboxStore = create<SuggestionInboxState>()((set) => ({
  documentId: null,
  items: [],
  arrivals: [],
  openedAtMs: null,
  announcement: "",
  actions: NO_ACTIONS,
  publish: ({ documentId, items, actions }) =>
    set((state) => {
      if (
        state.documentId === documentId &&
        state.openedAtMs !== null &&
        areInboxItemsEquivalent(state.items, items)
      ) {
        /*
          Keep the existing arrays so selectors stay referentially stable
          across ChatPanel's frequent re-renders; refresh only the actions.
        */
        return state.actions === actions ? state : { actions };
      }
      return { ...reduceInboxPublish({ state, documentId, items, nowMs: Date.now() }), actions };
    }),
  completeArrival: (suggestionId) =>
    set((state) => {
      const item = state.items.find((candidate) => candidate.id === suggestionId);
      return {
        arrivals: state.arrivals.filter((arrival) => arrival.suggestionId !== suggestionId),
        announcement:
          item === undefined
            ? state.announcement
            : `New suggestion from ${item.personaName}: ${item.title}`,
      };
    }),
  reset: () =>
    set({
      documentId: null,
      items: [],
      arrivals: [],
      openedAtMs: null,
      announcement: "",
      actions: NO_ACTIONS,
    }),
}));

/*
  One pin on the canvas edge: every pending suggestion that targets the same
  block, drawn in the first one's agent color with a count when there are
  several.
*/
export interface SuggestionPin {
  blockId: string;
  color: string;
  items: InboxSuggestion[];
}

/*
  Group pending suggestions into pins. A suggestion pins to its FIRST target
  block that still exists in this frame; one whose targets are all gone (or
  that names none) has no pin and lives in the inbox only.
*/
export function buildSuggestionPins({
  items,
  hasBlock,
}: {
  items: readonly InboxSuggestion[];
  hasBlock: (blockId: string) => boolean;
}): SuggestionPin[] {
  const pinsByBlockId = new Map<string, SuggestionPin>();
  for (const item of items) {
    const blockId = item.targetBlockIds.find((candidate) => hasBlock(candidate));
    if (blockId === undefined) {
      continue;
    }
    const pin = pinsByBlockId.get(blockId);
    if (pin === undefined) {
      pinsByBlockId.set(blockId, { blockId, color: item.personaColor, items: [item] });
    } else {
      pin.items.push(item);
    }
  }
  return [...pinsByBlockId.values()];
}

export interface InboxAgentGroup {
  personaSlug: string;
  personaName: string;
  personaColor: string;
  items: InboxSuggestion[];
}

/*
  The inbox list: one group per agent, in the order each agent first
  appears (the controller already orders by freshness).
*/
export function groupSuggestionsByAgent(items: readonly InboxSuggestion[]): InboxAgentGroup[] {
  const groupsBySlug = new Map<string, InboxAgentGroup>();
  for (const item of items) {
    const group = groupsBySlug.get(item.personaSlug);
    if (group === undefined) {
      groupsBySlug.set(item.personaSlug, {
        personaSlug: item.personaSlug,
        personaName: item.personaName,
        personaColor: item.personaColor,
        items: [item],
      });
    } else {
      group.items.push(item);
    }
  }
  return [...groupsBySlug.values()];
}

/*
  Stack pin tops so no two overlap: each pin sits at its block's top unless
  the one above it is still in the way. Input and output are in the rail's
  own pixels, sorted by the caller's order of blocks.
*/
export function stackPinTops({
  tops,
  minGap,
}: {
  tops: readonly number[];
  minGap: number;
}): number[] {
  const order = tops.map((top, index) => ({ top, index })).sort((a, b) => a.top - b.top);
  const stacked = new Array<number>(tops.length);
  let previousTop = Number.NEGATIVE_INFINITY;
  for (const { top, index } of order) {
    const nextTop = Math.max(top, previousTop + minGap);
    stacked[index] = nextTop;
    previousTop = nextTop;
  }
  return stacked;
}

/*
  Publish the controller's pending cards. Called ONCE, next to the
  `usePersonaAdvisors()` that owns them. Actions go through a ref so a
  click always reaches the controller as it exists at click time.
*/
export function usePublishSuggestionInbox(personaAdvisors: PersonaAdvisorsController): void {
  const documentId = useEditorStore((state) => state.documentId);
  /*
    The same subscription the controller holds (Convex shares it), read
    here only for each finding's creation time, which the card drops.
  */
  const findingRows = useQuery(
    api.personaFindings.listOpenFindings,
    documentId !== null ? { documentId } : "skip",
  );
  const createdAtMsById = new Map(
    (findingRows ?? []).map((row) => [row.findingId as string, row.createdAtMs]),
  );
  const controllerRef = useRef(personaAdvisors);
  useEffect(() => {
    controllerRef.current = personaAdvisors;
  });

  const pendingCards = personaAdvisors.cards.filter((card) => card.appliedState === null);
  const items: InboxSuggestion[] = pendingCards.map(({ suggestion }) => ({
    id: suggestion.id,
    personaSlug: suggestion.personaSlug ?? suggestion.personaName,
    personaName: suggestion.personaName,
    personaColor: suggestion.personaColor,
    title: suggestion.title,
    description: suggestion.description,
    targetBlockIds: [...suggestion.targetBlockIds],
    canApply: suggestion.ops.length > 0,
    /*
      Unknown means backlog: never animate what cannot be dated.
    */
    createdAtMs: createdAtMsById.get(suggestion.id) ?? 0,
  }));
  const itemsKey = JSON.stringify(items);

  const actionsRef = useRef<SuggestionInboxActions>({
    apply: (suggestionId) => controllerRef.current.applySuggestion(suggestionId),
    dismiss: (suggestionId) => controllerRef.current.dismissSuggestion(suggestionId),
  });

  useEffect(() => {
    useSuggestionInboxStore.getState().publish({
      documentId,
      items: JSON.parse(itemsKey) as InboxSuggestion[],
      actions: actionsRef.current,
    });
  }, [documentId, itemsKey]);

  useEffect(
    () => () => {
      useSuggestionInboxStore.getState().reset();
    },
    [],
  );
}
