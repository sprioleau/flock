"use client";

import { useCallback, useSyncExternalStore } from "react";
import { useHotkeys } from "react-hotkeys-hook";

/*
  Debug mode for Flows: shows each run's resolved prompt, model and cost.
  Deliberately hidden. Nothing in the UI offers it; you turn it on with
  Ctrl+Shift+D (Cmd+Shift+D on a Mac) or by setting the localStorage key
  below to "1". The choice sticks per browser.
*/
export const FLOWS_DEBUG_STORAGE_KEY = "flock:flows:debug";

const listeners = new Set<() => void>();

function readIsDebugEnabled(): boolean {
  return window.localStorage.getItem(FLOWS_DEBUG_STORAGE_KEY) === "1";
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function useFlowsDebugMode(): boolean {
  const isDebugEnabled = useSyncExternalStore(subscribe, readIsDebugEnabled, () => false);
  const toggle = useCallback(() => {
    if (readIsDebugEnabled()) {
      window.localStorage.removeItem(FLOWS_DEBUG_STORAGE_KEY);
    } else {
      window.localStorage.setItem(FLOWS_DEBUG_STORAGE_KEY, "1");
    }
    listeners.forEach((listener) => listener());
  }, []);
  useHotkeys("mod+shift+d", toggle, { preventDefault: true, enableOnFormTags: true });
  return isDebugEnabled;
}
