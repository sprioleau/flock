import type { Id } from "@convex/_generated/dataModel";
import posthog from "posthog-js";

/*
  The ONE client-side call to POST /api/brand-kit/generate (the website
  scraper pipeline). Extracted out of BrandKitPanel's inline fetch so a
  second surface — the brand-first onboarding gate — can drive the exact
  same generate flow instead of growing a second copy that drifts on the
  request shape or the fallback error copy.

  Route contract (see app/api/brand-kit/generate/route.ts): the body is
  ALWAYS `{ isOk: true, jobId }` or `{ isOk: false, message }`, on every
  status code. The saved kit and progress then arrive reactively from Convex.
  This wrapper's own catch only covers what the route cannot mean to answer —
  the route unreachable, or a reply that isn't JSON at all.
*/
const UNREACHABLE_MESSAGE =
  "Couldn't generate a brand kit from that URL right now. Check the address and try again.";

export type BrandKitGenerationStartResult =
  | { isOk: true; jobId: Id<"brandKitGenerationJobs"> }
  | { isOk: false; message: string };

export async function generateBrandKitFromUrl({
  url,
  sessionId,
}: {
  url: string;
  sessionId: string;
}): Promise<BrandKitGenerationStartResult> {
  try {
    const response = await fetch("/api/brand-kit/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, sessionId }),
    });
    const result = (await response.json()) as BrandKitGenerationStartResult;
    posthog.capture("brand_kit_generation_requested", { is_ok: result.isOk });
    return result;
  } catch {
    posthog.capture("brand_kit_generation_requested", { is_ok: false });
    return { isOk: false, message: UNREACHABLE_MESSAGE };
  }
}

/*
  What a person sees when a scan fails (scan-failure audit item). The server's
  reason is often developer copy ("isn't configured on this server"), so it
  goes to the console for whoever is debugging and the person gets one plain
  sentence plus a way forward.
*/
export const BRAND_SCAN_FAILED_MESSAGE = "We couldn't scan that site right now.";

export function describeBrandScanFailure(serverMessage: string | undefined): string {
  if (serverMessage !== undefined) {
    console.warn("[brand-kit] scan failed:", serverMessage);
  }
  return BRAND_SCAN_FAILED_MESSAGE;
}
