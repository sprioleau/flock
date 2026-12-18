/*
  Whether voice mode exists for this visitor at all. It is a two-way door:
  the PostHog flag `voice-mode` decides for real users, and a per-browser
  override decides for the owner on a preview or local build where PostHog
  has no token (and for the end-to-end suite).

  Order: an explicit override always wins, in either direction, so the flag
  can be on for everyone and still be switched off in one browser. With no
  override, the flag decides. With neither, voice mode is off.
*/

export const VOICE_MODE_FLAG_KEY = "voice-mode";
export const VOICE_MODE_OVERRIDE_STORAGE_KEY = "flock:voice-mode-override";
/*
  `?voice=on` or `?voice=off` on any studio URL writes the override, so a
  preview deploy can be tried without opening dev tools.
*/
export const VOICE_MODE_OVERRIDE_QUERY_PARAM = "voice";

export type VoiceModeOverride = "on" | "off" | null;

export function parseVoiceModeOverride(value: string | null | undefined): VoiceModeOverride {
  return value === "on" || value === "off" ? value : null;
}

export function resolveIsVoiceModeEnabled({
  override,
  isFlagEnabled,
}: {
  override: VoiceModeOverride;
  isFlagEnabled: boolean;
}): boolean {
  if (override !== null) {
    return override === "on";
  }
  return isFlagEnabled;
}
