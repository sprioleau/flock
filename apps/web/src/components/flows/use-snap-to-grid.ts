"use client";

import { useCallback, useSyncExternalStore } from "react";

/*
  Snap to grid for the Flows canvas. On by default; the choice sticks per
  browser.
*/
export const FLOWS_SNAP_STORAGE_KEY = "flock:flows:snap";

const listeners = new Set<() => void>();

function readIsSnapEnabled(): boolean {
  return window.localStorage.getItem(FLOWS_SNAP_STORAGE_KEY) !== "0";
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function useSnapToGrid(): { isSnapEnabled: boolean; setIsSnapEnabled: (isEnabled: boolean) => void } {
  const isSnapEnabled = useSyncExternalStore(subscribe, readIsSnapEnabled, () => true);
  const setIsSnapEnabled = useCallback((isEnabled: boolean) => {
    window.localStorage.setItem(FLOWS_SNAP_STORAGE_KEY, isEnabled ? "1" : "0");
    listeners.forEach((listener) => listener());
  }, []);
  return { isSnapEnabled, setIsSnapEnabled };
}
