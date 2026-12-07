"use client";

import { useSyncExternalStore } from "react";
import { getOrCreateSessionId } from "@/lib/session";

function subscribe(): () => void {
  return () => undefined;
}

/*
  The browser's anonymous session id, or null during server rendering. Read
  through useSyncExternalStore so the first client render already has it.
*/
export function useSessionId(): string | null {
  return useSyncExternalStore(subscribe, getOrCreateSessionId, () => null);
}
