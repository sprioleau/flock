"use client";

import { useEffect, useSyncExternalStore } from "react";

/*
  One app-wide debug mode, off by default and never offered in the UI.
  It reveals the developer lenses users should not see: the Version
  history sheet and the Op inspector.

  Turn it on with ?debug=1 on any studio URL (?debug=0 turns it off) or
  with Ctrl+Alt+Shift+D (Cmd+Alt+Shift+D on a Mac). The choice is kept in
  localStorage, so it survives reloads in this browser only.

  Exposed through useSyncExternalStore: the server render and the first
  hydration pass see "off", the stored value applies right after mount and
  a "storage" listener keeps other tabs in step.
*/

export const DEBUG_MODE_STORAGE_KEY = "flock:debug-mode";

const ON_VALUES = new Set(["1", "true", "on", "yes"]);
const OFF_VALUES = new Set(["0", "false", "off", "no"]);

/*
  What a ?debug= query asks for: true, false or null when the URL says
  nothing (or something unrecognised), which leaves the stored value alone.
*/
export function resolveDebugParam(search: string): boolean | null {
  const value = new URLSearchParams(search).get("debug");
  if (value === null) {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  if (ON_VALUES.has(normalized)) {
    return true;
  }
  if (OFF_VALUES.has(normalized)) {
    return false;
  }
  return null;
}

/*
  Ctrl or Cmd, plus Alt and Shift, plus D. Matched on the physical key so
  the Mac's Option layer (which turns D into another character) still
  counts.
*/
export function isDebugToggleShortcut(event: {
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): boolean {
  return (
    event.code === "KeyD" && (event.metaKey || event.ctrlKey) && event.altKey && event.shiftKey
  );
}

/*
  The stored flag. Anything other than the exact "1" written below reads
  as off, so a corrupt value can never switch the lenses on.
*/
export function parseStoredDebugMode(raw: string | null): boolean {
  return raw === "1";
}

let cachedIsEnabled = false;
let hasReadStorage = false;
const listeners = new Set<() => void>();

function readFromStorage(): boolean {
  try {
    return parseStoredDebugMode(window.localStorage.getItem(DEBUG_MODE_STORAGE_KEY));
  } catch {
    return false;
  }
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function getSnapshot(): boolean {
  if (!hasReadStorage) {
    cachedIsEnabled = readFromStorage();
    hasReadStorage = true;
  }
  return cachedIsEnabled;
}

function getServerSnapshot(): boolean {
  return false;
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key !== null && event.key !== DEBUG_MODE_STORAGE_KEY) {
    return;
  }
  cachedIsEnabled = readFromStorage();
  notifyListeners();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener("storage", handleStorageEvent);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener("storage", handleStorageEvent);
    }
  };
}

export function setDebugMode(isEnabled: boolean): void {
  cachedIsEnabled = isEnabled;
  hasReadStorage = true;
  try {
    if (isEnabled) {
      window.localStorage.setItem(DEBUG_MODE_STORAGE_KEY, "1");
    } else {
      window.localStorage.removeItem(DEBUG_MODE_STORAGE_KEY);
    }
  } catch {
    /*
      Storage unavailable: the in-memory value still holds for this tab.
    */
  }
  notifyListeners();
}

export function useDebugMode(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/*
  Applies ?debug= once on mount and listens for the toggle shortcut.
  Mounted once, in the studio toolbar.
*/
export function useDebugModeControls(): void {
  useEffect(() => {
    const requested = resolveDebugParam(window.location.search);
    if (requested !== null && requested !== getSnapshot()) {
      setDebugMode(requested);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (!isDebugToggleShortcut(event)) {
        return;
      }
      event.preventDefault();
      setDebugMode(!getSnapshot());
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
}
