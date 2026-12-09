import type { BlockId } from "@flock/email-sdk";

/*
  What the Layers tab remembers between visits: which rows each draft has
  folded shut, and whether the tree follows the canvas selection. Kept in
  localStorage, with an in-memory copy so the panel still works (for this
  visit) when storage is blocked or full. Shaped for useSyncExternalStore:
  reads return the same string until a write changes it.
*/

export type LayersStorage = Pick<Storage, "getItem" | "setItem">;

const COLLAPSED_KEY_PREFIX = "flock:layers:collapsed:";
const FOLLOW_SELECTION_KEY = "flock:layers:follow-selection";

export function getCollapsedLayersStorageKey(documentId: string): string {
  return `${COLLAPSED_KEY_PREFIX}${documentId}`;
}

/*
  The stored form back into a set. Anything unreadable means nothing is
  collapsed, the same as a draft never opened here.
*/
export function parseCollapsedLayerIds(raw: string | null): Set<BlockId> {
  if (raw === null) {
    return new Set();
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((value): value is BlockId => typeof value === "string"))
      : new Set();
  } catch {
    return new Set();
  }
}

export function createLayersPreferences(getStorage: () => LayersStorage | null) {
  const memory = new Map<string, string>();
  const listeners = new Set<() => void>();

  function read(key: string): string | null {
    const remembered = memory.get(key);
    if (remembered !== undefined) {
      return remembered;
    }
    try {
      return getStorage()?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  function write({ key, value }: { key: string; value: string }): void {
    memory.set(key, value);
    try {
      getStorage()?.setItem(key, value);
    } catch {
      /*
        Storage blocked or full: the in-memory copy carries this visit.
      */
    }
    for (const listener of listeners) {
      listener();
    }
  }

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    readCollapsedRaw(documentId: string | null): string | null {
      return documentId === null ? null : read(getCollapsedLayersStorageKey(documentId));
    },
    writeCollapsed({ documentId, ids }: { documentId: string | null; ids: Iterable<BlockId> }): void {
      if (documentId === null) {
        return;
      }
      write({ key: getCollapsedLayersStorageKey(documentId), value: JSON.stringify([...ids]) });
    },
    /*
      On unless the person turned it off.
    */
    readIsFollowingSelection(): boolean {
      return read(FOLLOW_SELECTION_KEY) !== "false";
    },
    writeIsFollowingSelection(isFollowing: boolean): void {
      write({ key: FOLLOW_SELECTION_KEY, value: String(isFollowing) });
    },
  };
}

export type LayersPreferences = ReturnType<typeof createLayersPreferences>;

function getBrowserStorage(): LayersStorage | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export const layersPreferences = createLayersPreferences(getBrowserStorage);
