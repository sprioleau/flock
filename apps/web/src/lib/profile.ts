"use client";

import { useEffect, useState } from "react";
import { initialsFor } from "@/lib/initials";
import { deriveIdentity, derivePresenceUserId, DISPLAY_NAME_STORAGE_KEY } from "@/lib/presence";
import { getOrCreateSessionId } from "@/lib/session";

/*
  How this person shows up to collaborators: the name on their cursor and
  avatar, and the color of both. It is the same identity the editor's
  presence layer broadcasts, read outside the editor so the sidebar and
  Settings can show and change it.

  The name is a local override over the auto-generated adjective-animal name
  (see lib/presence.tsx); the color always comes from the session.
*/
export type Profile = {
  name: string;
  generatedName: string;
  color: string;
  initials: string;
  hasCustomName: boolean;
};

const PROFILE_CHANGE_EVENT = "flock-profile-change";

function readProfile(): Profile {
  const generated = deriveIdentity(derivePresenceUserId(getOrCreateSessionId()));
  const stored = window.localStorage.getItem(DISPLAY_NAME_STORAGE_KEY)?.trim() ?? "";
  const name = stored.length > 0 ? stored : generated.name;
  return {
    name,
    generatedName: generated.name,
    color: generated.color,
    initials: initialsFor(name),
    hasCustomName: stored.length > 0,
  };
}

/*
  Empty clears the override and brings the generated name back, the same
  rule the editor's own name field follows. Open editor tabs pick the change
  up from the storage event.
*/
export function saveDisplayName(name: string) {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    window.localStorage.removeItem(DISPLAY_NAME_STORAGE_KEY);
  } else {
    window.localStorage.setItem(DISPLAY_NAME_STORAGE_KEY, trimmed);
  }
  window.dispatchEvent(new Event(PROFILE_CHANGE_EVENT));
}

/*
  Null on the server and the first client paint, since the name lives in
  this browser.
*/
export function useProfile(): Profile | null {
  const [profile, setProfile] = useState<Profile | null>(null);
  useEffect(() => {
    function refresh() {
      setProfile(readProfile());
    }
    refresh();
    window.addEventListener(PROFILE_CHANGE_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(PROFILE_CHANGE_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  return profile;
}
