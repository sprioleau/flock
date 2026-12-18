"use client";

import { useEffect, useSyncExternalStore } from "react";
import posthog from "posthog-js";
import {
  parseVoiceModeOverride,
  resolveIsVoiceModeEnabled,
  VOICE_MODE_FLAG_KEY,
  VOICE_MODE_OVERRIDE_QUERY_PARAM,
  VOICE_MODE_OVERRIDE_STORAGE_KEY,
  type VoiceModeOverride,
} from "@/lib/voice-mode/voice-mode-flag";

/*
  React's view of the voice mode gate (lib/voice-mode/voice-mode-flag.ts):
  the PostHog flag, unless this browser carries an override.

  Hydration-safe: the server and the first client paint both say "off", and
  the real answer arrives right after mount, so a flagged-off visitor never
  sees the bar flash.
*/

const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function readOverride(): VoiceModeOverride {
  try {
    return parseVoiceModeOverride(window.localStorage.getItem(VOICE_MODE_OVERRIDE_STORAGE_KEY));
  } catch {
    return null;
  }
}

function readIsFlagEnabled(): boolean {
  /*
    No token means PostHog never initialised (instrumentation-client.ts);
    asking it would only log a warning.
  */
  const isPostHogLoaded = (posthog as unknown as { __loaded?: boolean }).__loaded === true;
  return isPostHogLoaded && posthog.isFeatureEnabled(VOICE_MODE_FLAG_KEY) === true;
}

function getSnapshot(): boolean {
  return resolveIsVoiceModeEnabled({ override: readOverride(), isFlagEnabled: readIsFlagEnabled() });
}

function getServerSnapshot(): boolean {
  return false;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const handleStorage = (event: StorageEvent): void => {
    if (event.key === null || event.key === VOICE_MODE_OVERRIDE_STORAGE_KEY) {
      listener();
    }
  };
  window.addEventListener("storage", handleStorage);
  const isPostHogLoaded = (posthog as unknown as { __loaded?: boolean }).__loaded === true;
  const stopFlagUpdates = isPostHogLoaded ? posthog.onFeatureFlags(() => listener()) : undefined;
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", handleStorage);
    stopFlagUpdates?.();
  };
}

export function useIsVoiceModeEnabled(): boolean {
  /*
    `?voice=on` / `?voice=off` writes the override once, then everything
    reads it from storage like any other visit.
  */
  useEffect(() => {
    const requested = parseVoiceModeOverride(
      new URLSearchParams(window.location.search).get(VOICE_MODE_OVERRIDE_QUERY_PARAM),
    );
    if (requested === null) {
      return;
    }
    try {
      window.localStorage.setItem(VOICE_MODE_OVERRIDE_STORAGE_KEY, requested);
    } catch {
      return;
    }
    notifyListeners();
  }, []);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
