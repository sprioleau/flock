"use client";

import { useConvex, useConvexAuth } from "convex/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { PageStatus } from "@/components/app-shell/PageStatus";
import { authClient } from "@/lib/auth/auth-client";
import { DASHBOARD_PATH, isAuthEnabled } from "@/lib/auth/config";
import { ensureAnonymousIdentity } from "@/lib/auth/ensure-anonymous-identity";
import { buildSaveBrandKitPayload } from "@/lib/brand-kit";
import {
  buildDemoBrandDrafts,
  DEMO_BRAND_SLUGS,
  DEMO_BRANDS,
  findDemoBrand,
} from "@/lib/demo-brands";
import { buildDemoBrandKitForOrigin } from "@/lib/demo-brands/kits";
import {
  chooseDemoBrandSlug,
  readDemoBrandCookie,
  readRememberedDemoCanvas,
  rememberDemoCanvas,
  writeDemoBrandCookie,
} from "@/lib/demo-brands/demo-brand-choice";
import { getOrCreateSessionId } from "@/lib/session";

/*
  /start: the front door for a visitor who has not claimed an account.

  Opens the studio on a canvas that already belongs to a real brand, so the
  first thing a stranger sees is Flock doing its job (a brand kit pulled from
  a real homepage, finished drafts in that brand) rather than a form or a
  generic starter email. Modelled on /demo's DemoBootstrap: identity first,
  provision, then hand over to the real studio.

    1. Identity: an anonymous session, so the kit and canvas are owned and
       survive a later "Save your work".
    2. Brand: ?brand= (the switcher), else the cookie, else random. The
       choice is written back to the cookie.
    3. Canvas: the one this browser already has for that brand, else a new
       canvas with the brand's drafts.
    4. Kit: the brand's kit is saved as the visitor's brand kit and bound to
       the canvas, so brand settings, "replace brand" and every agent see a
       normal, editable kit.

  A visitor whose kit is their OWN (they scanned or built one) is not pushed
  into a demo brand by a plain visit: that would overwrite their kit. They go
  to their dashboard instead. Only an explicit switch (?brand=) replaces it.
*/
const CONVEX_IDENTITY_WAIT_MS = 15_000;

/*
  The whole setup, start to finish. Past this the visitor gets the Try again
  screen instead of a spinner that never ends (a rate-limited sign-in used to
  leave /start spinning forever).
*/
const OPEN_EDITOR_TIMEOUT_MS = 30_000;

type StartFailure = "busy" | "unreachable";

/*
  A failure we can name. "busy" covers a rate limit, a refused sign-in and a
  setup that ran out of time: all of them clear up if the visitor waits.
*/
class StartError extends Error {
  readonly failure: StartFailure;
  constructor(failure: StartFailure, message: string) {
    super(message);
    this.failure = failure;
  }
}

const BUSY_ERROR_PATTERN = /rate.?limit|too many|429|signed out|unauthori[sz]ed|unauthenticated/i;

export function classifyStartFailure(error: unknown): StartFailure {
  if (error instanceof StartError) {
    return error.failure;
  }
  const message = error instanceof Error ? error.message : String(error);
  return BUSY_ERROR_PATTERN.test(message) ? "busy" : "unreachable";
}

const FAILURE_COPY: Record<StartFailure, { title: string; description: string }> = {
  busy: {
    title: "Flock is busy right now",
    description: "A lot of people are trying it at once. Give it a minute, then try again.",
  },
  unreachable: {
    title: "Couldn't open the editor",
    description: "Check your connection and try again.",
  },
};

export function DemoBrandBootstrap() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedSlug = searchParams.get("brand");
  const convexClient = useConvex();
  const [failure, setFailure] = useState<StartFailure | null>(null);
  const [attempt, setAttempt] = useState(0);
  const isStartedRef = useRef(false);
  /*
    Signing in anonymously sets the session cookie, but the Convex client
    only starts sending the new identity once it has fetched a token for it.
    A mutation fired in between reaches the server signed out and is refused
    ("You're signed out…"). A first visit that lands straight on /start (a
    shared /start?brand= link) hits that window every time, so the provisioning
    below waits for the Convex client to report the identity first.
  */
  const { isAuthenticated: isConvexAuthenticated } = useConvexAuth();
  const isConvexAuthenticatedRef = useRef(isConvexAuthenticated);
  const convexAuthWaitersRef = useRef<Array<() => void>>([]);

  useEffect(() => {
    isConvexAuthenticatedRef.current = isConvexAuthenticated;
    if (!isConvexAuthenticated) {
      return;
    }
    for (const resolveWaiter of convexAuthWaitersRef.current) {
      resolveWaiter();
    }
    convexAuthWaitersRef.current = [];
  }, [isConvexAuthenticated]);

  useEffect(() => {
    if (isStartedRef.current) {
      return;
    }
    isStartedRef.current = true;

    function waitForConvexIdentity(): Promise<void> {
      if (!isAuthEnabled() || isConvexAuthenticatedRef.current) {
        return Promise.resolve();
      }
      return new Promise((resolve) => {
        convexAuthWaitersRef.current.push(resolve);
        /*
          Never hang the loading screen: after a while, go ahead and let the
          mutation's own error drive the "Try again" screen.
        */
        window.setTimeout(resolve, CONVEX_IDENTITY_WAIT_MS);
      });
    }

    async function openDemoBrand(): Promise<string> {
      const identityOutcome = await ensureAnonymousIdentity({
        isAuthEnabled: isAuthEnabled(),
        getSession: () => authClient.getSession(),
        signInAnonymously: async () => {
          /*
            Better Auth reports a 429 as a returned error, not a throw.
            Throwing here is what lets the helper report "unavailable".
          */
          const { error } = await authClient.signIn.anonymous();
          if (error) {
            throw new StartError("busy", `Anonymous sign-in refused (${error.status ?? "unknown"}).`);
          }
        },
      });
      if (identityOutcome === "unavailable") {
        throw new StartError("busy", "Could not start an anonymous session.");
      }
      await waitForConvexIdentity();
      const sessionId = getOrCreateSessionId();

      const isExplicitSwitch = requestedSlug !== null;
      if (!isExplicitSwitch) {
        const existingKit = await convexClient.query(api.brandKits.getActiveBrandKit, {
          sessionId,
        });
        if (existingKit !== null && isVisitorsOwnKit(existingKit)) {
          return DASHBOARD_PATH;
        }
      }

      const slug = chooseDemoBrandSlug({
        requestedSlug,
        rememberedSlug: readDemoBrandCookie(document.cookie),
        availableSlugs: DEMO_BRAND_SLUGS,
        random: Math.random,
      });
      writeDemoBrandCookie(slug);
      const brand = findDemoBrand(slug);
      if (brand === undefined) {
        throw new Error(`Unknown demo brand ${slug}.`);
      }

      await convexClient.mutation(api.brandKits.saveBrandKit, {
        sessionId,
        brandKit: buildSaveBrandKitPayload(
          buildDemoBrandKitForOrigin({ brand, origin: window.location.origin }),
        ),
      });

      const remembered = readRememberedDemoCanvas(slug);
      if (remembered !== null) {
        const rememberedSlug = await convexClient
          .query(api.demoBrands.getCanvasDemoBrand, {
            canvasId: remembered.canvasId as Id<"canvases">,
          })
          .catch(() => null);
        if (rememberedSlug === slug) {
          await convexClient.mutation(api.brandKits.bindSessionKitToCanvas, {
            canvasId: remembered.canvasId as Id<"canvases">,
            sessionId,
          });
          return `/studio?doc=${remembered.documentId}`;
        }
      }

      const { canvasId, documentIds } = await convexClient.mutation(
        api.demoBrands.provisionDemoBrandCanvas,
        {
          sessionId,
          demoBrandSlug: slug,
          canvasTitle: `${brand.name} campaign`,
          drafts: buildDemoBrandDrafts(brand, window.location.origin),
        },
      );
      rememberDemoCanvas(slug, { canvasId, documentId: documentIds[0] });
      return `/studio?doc=${documentIds[0]}`;
    }

    /*
      Whichever settles first wins: a late success after the timeout must not
      yank the visitor away from the Try again screen.
    */
    let hasSettled = false;
    const timeout = window.setTimeout(() => {
      if (hasSettled) {
        return;
      }
      hasSettled = true;
      console.error("[demo-brands] opening a demo brand timed out");
      setFailure("busy");
    }, OPEN_EDITOR_TIMEOUT_MS);

    openDemoBrand()
      .then((destination) => {
        if (hasSettled) {
          return;
        }
        hasSettled = true;
        router.replace(destination);
      })
      .catch((error: unknown) => {
        if (hasSettled) {
          return;
        }
        hasSettled = true;
        console.error("[demo-brands] could not open a demo brand", error);
        setFailure(classifyStartFailure(error));
      })
      .finally(() => window.clearTimeout(timeout));
  }, [convexClient, router, requestedSlug, attempt]);

  if (failure !== null) {
    return (
      <PageStatus
        tone="error"
        title={FAILURE_COPY[failure].title}
        description={FAILURE_COPY[failure].description}
        primaryAction={{
          label: "Try again",
          onClick: () => {
            isStartedRef.current = false;
            setFailure(null);
            setAttempt((current) => current + 1);
          },
        }}
        secondaryAction={{ label: "Start a blank email", onClick: () => router.replace("/studio") }}
      />
    );
  }

  return <PageStatus tone="loading" title="Setting up your email…" />;
}

/*
  A kit the visitor made themselves: not Flock's starter kit and not one of
  the demo brands.
*/
function isVisitorsOwnKit(kit: { isStarterKit?: boolean; sourceUrl?: string }): boolean {
  if (kit.isStarterKit === true) {
    return false;
  }
  return !DEMO_BRANDS.some((brand) => brand.kit.sourceUrl === kit.sourceUrl);
}
