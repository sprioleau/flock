"use client";

import { useConvex, useConvexAuth } from "convex/react";
import { Loader2Icon, TriangleAlertIcon } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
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
       survive a later "Claim this canvas".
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

export function DemoBrandBootstrap() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedSlug = searchParams.get("brand");
  const convexClient = useConvex();
  const [hasFailed, setHasFailed] = useState(false);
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
      await ensureAnonymousIdentity({
        isAuthEnabled: isAuthEnabled(),
        getSession: () => authClient.getSession(),
        signInAnonymously: async () => {
          await authClient.signIn.anonymous();
        },
      });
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

    openDemoBrand()
      .then((destination) => router.replace(destination))
      .catch((error: unknown) => {
        console.error("[demo-brands] could not open a demo brand", error);
        setHasFailed(true);
      });
  }, [convexClient, router, requestedSlug, attempt]);

  return (
    <div className="flex h-dvh w-full flex-col items-center justify-center gap-3 px-6 text-center">
      {hasFailed ? (
        <>
          <TriangleAlertIcon className="size-8 text-destructive" />
          <div>
            <p className="text-sm font-medium">Couldn&apos;t open the editor</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Check your connection and try again.
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={() => {
                isStartedRef.current = false;
                setHasFailed(false);
                setAttempt((current) => current + 1);
              }}
            >
              Try again
            </Button>
            <Button size="sm" variant="outline" onClick={() => router.replace("/studio")}>
              Start a blank email
            </Button>
          </div>
        </>
      ) : (
        <>
          <Loader2Icon className="size-6 animate-spin text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Setting up your canvas…</p>
        </>
      )}
    </div>
  );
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
