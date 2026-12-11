"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { useCallback, useState } from "react";
import posthog from "posthog-js";
import { getOrCreateSessionId } from "@/lib/session";
import { authClient } from "./auth-client";
import { isAuthEnabled } from "./config";
import {
  describeMagicLinkError,
  OFFLINE_FAILURE_MESSAGE,
  SAVE_WORK_EMPTY_EMAIL,
} from "./magic-link-copy";
import { buildWelcomeCallbackURL } from "./welcome-destination";

/*
  The one seam any UI needs to offer "keep my work".

  Identity comes from the Convex query rather than the Better Auth client
  session on purpose: `api.auth.getCurrentUser` runs behind
  `ctx.auth.getUserIdentity()`, so what this returns is what the SERVER
  believes about the caller — the same thing every ownership check uses. A
  client-side session object could be stale or, in the worst case, wrong.

  The whole hook is inert when the roll-out flag is off: `identity` is null,
  `isEnabled` is false, and a UI can hide the affordance with one boolean.
*/

export type MagicLinkRequestState =
  | { status: "idle" }
  | { status: "sending" }
  | { status: "sent"; email: string }
  | { status: "failed"; message: string };

export type FlockIdentity = {
  id: string;
  email: string;
  isAnonymous: boolean;
};

export type CreditBalance = {
  limit: number;
  spent: number;
  remaining: number;
  resetsAtMs: number;
  /*
    False for anonymous sessions, which get the stricter tier.
  */
  isClaimedTier: boolean;
};

export function useFlockAuth(): {
  isEnabled: boolean;
  /*
    Better Auth is still restoring or checking the browser session. Cached
    Convex query results must not be interpreted as the final signed-out
    state during this window.
  */
  isSessionPending: boolean;
  /*
    Undefined while the identity query is in flight; null when signed out.
  */
  identity: FlockIdentity | null | undefined;
  /*
    True when there is an identity that has not yet been claimed by email.
  */
  isUnclaimed: boolean;
  /*
    Undefined until the allowance query resolves; null when the server can
    attribute no allowance to this caller at all — a signed-out visitor on a
    strict deployment, whose claimed session id names nobody
    (convex/authCredits.ts). Callers must render nothing rather than a number:
    there is no honest number to show.
  */
  credits: CreditBalance | null | undefined;
  magicLinkRequest: MagicLinkRequestState;
  sendMagicLink: (args: { email: string; returnTo?: string }) => Promise<MagicLinkRequestState>;
  resetMagicLinkRequest: () => void;
  signOut: () => Promise<void>;
} {
  const isEnabled = isAuthEnabled();
  const { isPending: isSessionPending } = authClient.useSession();
  const identity = useQuery(api.auth.getCurrentUser, isEnabled ? {} : "skip");
  /*
    The legacy id is still passed as the pre-roll-out fallback key; a verified
    identity always wins server-side (convex/authIdentity.ts). Read once and
    lazily — client components also render on the server, where there is no
    localStorage to read.
  */
  const [claimedSessionId] = useState(() =>
    typeof window === "undefined" ? "" : getOrCreateSessionId(),
  );
  /*
    DELIBERATELY NOT GATED ON `identity`. It is tempting, since on a strict
    deployment a signed-out caller can only ever be told null — but with strict
    mode OFF the claimed id IS the ownership key, so a signed-out caller has a
    real, meaningful balance and skipping the query would hide it. The server
    decides what it can attribute and answers null when it cannot
    (convex/authCredits.ts); asking is always safe and never throws.
  */
  /*
    Not gated on `isEnabled` either. It used to be, and on a deployment with
    the roll-out flag off (every Vercel preview built without it) the query
    never ran, so `credits` stayed undefined forever and Settings showed
    "Checking your balance…" with nothing behind it. The server is the one
    place that knows whether this caller has an allowance.
  */
  const credits = useQuery(
    api.authCredits.getBalance,
    claimedSessionId.length > 0 ? { sessionId: claimedSessionId } : "skip",
  );
  const { request: magicLinkRequest, send: sendMagicLink, reset: resetMagicLinkRequest } =
    useMagicLinkRequest();

  /*
    Signing out of an ANONYMOUS identity would strand that user's work behind
    a key nothing can reach again, so the UI only ever offers this to a
    claimed account. Landing on `/` rather than reloading in place makes the
    new state unambiguous.
  */
  const signOut = useCallback(async () => {
    await authClient.signOut();
    window.location.assign("/");
  }, []);

  return {
    isEnabled,
    isSessionPending: isEnabled && isSessionPending,
    identity: isEnabled ? identity : null,
    isUnclaimed: identity !== undefined && identity !== null && identity.isAnonymous,
    credits,
    magicLinkRequest,
    sendMagicLink,
    resetMagicLinkRequest,
    signOut,
  };
}

/*
  One "email me a link" request: idle, sending, sent or failed. Kept apart
  from useFlockAuth so a form can own its own request without subscribing to
  the identity and allowance queries.
*/
export function useMagicLinkRequest(): {
  request: MagicLinkRequestState;
  send: (args: { email: string; returnTo?: string }) => Promise<MagicLinkRequestState>;
  reset: () => void;
} {
  const [request, setRequest] = useState<MagicLinkRequestState>({ status: "idle" });

  /*
    Resolves with the state it settled on, so a form can react to the
    outcome (start a resend timer) in its own handler.
  */
  const send = useCallback(
    async ({ email, returnTo }: { email: string; returnTo?: string }): Promise<MagicLinkRequestState> => {
      const settled = await requestMagicLink({ email, returnTo, onSending: () => setRequest({ status: "sending" }) });
      setRequest(settled);
      return settled;
    },
    [],
  );

  const reset = useCallback(() => {
    setRequest({ status: "idle" });
  }, []);

  return { request, send, reset };
}

async function requestMagicLink({
  email,
  returnTo,
  onSending,
}: {
  email: string;
  returnTo?: string;
  onSending: () => void;
}): Promise<MagicLinkRequestState> {
  const trimmedEmail = email.trim();
  if (trimmedEmail.length === 0) {
    return { status: "failed", message: SAVE_WORK_EMPTY_EMAIL };
  }
  onSending();
  try {
    const { error } = await authClient.signIn.magicLink({
      email: trimmedEmail,
      callbackURL: buildWelcomeCallbackURL(returnTo),
    });
    if (error) {
      return { status: "failed", message: describeMagicLinkError(error) };
    }
    posthog.capture("magic_link_requested");
    return { status: "sent", email: trimmedEmail };
  } catch {
    return { status: "failed", message: OFFLINE_FAILURE_MESSAGE };
  }
}
