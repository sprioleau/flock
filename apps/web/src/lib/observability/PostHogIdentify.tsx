"use client";

import posthog from "posthog-js";
import { useEffect, useRef } from "react";
import { useFlockAuth } from "@/lib/auth/use-flock-auth";

/*
  Ties PostHog's browser person to the Flock account once a visitor has
  claimed one by email, so replays, errors and pageviews from every device
  land on the same person. Anonymous identities are left as PostHog's own
  anonymous id: they are throwaway by design and identifying them would mint
  a person profile per visitor.

  Signing out resets PostHog so the next person on a shared browser does not
  inherit the account.
*/
export function PostHogIdentify(): null {
  const { identity } = useFlockAuth();
  const identifiedAs = useRef<string | null>(null);

  useEffect(() => {
    if (identity === undefined) {
      return;
    }
    if (identity !== null && !identity.isAnonymous) {
      if (identifiedAs.current !== identity.id) {
        posthog.identify(identity.id, { email: identity.email });
        identifiedAs.current = identity.id;
      }
      return;
    }
    if (identifiedAs.current !== null) {
      posthog.reset();
      identifiedAs.current = null;
    }
  }, [identity]);

  return null;
}
