import "server-only";
import { convexBetterAuthNextJs } from "@convex-dev/better-auth/nextjs";
import { api } from "@convex/_generated/api";
import { AUTH_BASE_PATH } from "./config";

/*
  Server-side auth surface: the `/api/auth/[...all]` handler plus helpers for
  reading the caller's identity from a Next route handler or server component.

  `getToken()` is the replacement for the hand-rolled session-cookie mirror
  (apps/web/src/lib/session-cookie.ts) once server routes move over: instead of
  reading a JS-writable cookie the client set, a route asks for the caller's
  signed Convex token and lets Convex verify it. The mirror is still in place
  — /api/chat and /api/saved-sections/enrich read it today — because those
  routes belong to other work in flight; see the implementation notes for the
  exact swap.
*/
const { convexUrl, convexSiteUrl } = readConvexUrls();

const {
  handler: forwardToConvex,
  getToken,
  isAuthenticated,
  preloadAuthQuery,
  fetchAuthQuery,
  fetchAuthMutation,
  fetchAuthAction,
} = convexBetterAuthNextJs({
  convexUrl,
  convexSiteUrl,
  basePath: AUTH_BASE_PATH,
});

export { getToken, isAuthenticated, preloadAuthQuery, fetchAuthQuery, fetchAuthMutation, fetchAuthAction };

/*
  The `/api/auth/[...all]` proxy, with one repair for OAuth navigations.

  Server-side `fetch` (undici) always sends `Sec-Fetch-Mode: cors`, so the
  forwarded request looks to Better Auth like a script's fetch. Its OAuth
  provider then answers a browser's top-level GET /oauth2/authorize with
  JSON (`{ redirect: true, url }`) instead of a 302, and the person sees a
  JSON page instead of the sign-in screen. When the ORIGINAL request was not
  a script's fetch, that JSON is turned back into the redirect it stands
  for. A real fetch from the page keeps its JSON.
*/
async function forwardWithNavigationRedirects(request: Request): Promise<Response> {
  const response = await forwardToConvex.GET(request);
  const isScriptFetch = request.headers.get("sec-fetch-mode") === "cors";
  const isJson = (response.headers.get("content-type") ?? "").includes("application/json");
  if (isScriptFetch || !isJson || response.status !== 200) {
    return response;
  }
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as { redirect?: unknown; url?: unknown } | null;
  if (body?.redirect !== true || typeof body.url !== "string") {
    return response;
  }
  const redirect = new Response(null, {
    status: 302,
    headers: { location: new URL(body.url, request.url).toString(), "cache-control": "no-store" },
  });
  for (const cookie of response.headers.getSetCookie()) {
    redirect.headers.append("set-cookie", cookie);
  }
  return redirect;
}

export const handler = {
  GET: forwardWithNavigationRedirects,
  POST: forwardToConvex.POST,
};

/*
  Is this request signed in? The ONE answer both sides of the front door use:
  `/` decides whether to show the login panel, and `/dashboard` decides
  whether to send you there. They must agree — two surfaces disagreeing about
  who is allowed in is how the retired access gate went wrong (see the note in
  app/page.tsx), and here it would be worse than a wrong answer: a
  disagreement is a redirect loop.

  An unreachable or misconfigured auth backend answers "no" rather than
  throwing. That strands nobody: `/` shows its two working buttons, and
  `/dashboard` forwards to `/`. The loop is impossible in that state precisely
  because both pages take the answer from here.
*/
export async function isAuthenticatedSafely(): Promise<boolean> {
  try {
    return await isAuthenticated();
  } catch {
    return false;
  }
}

/*
  Who is at the door: nobody, an anonymous session, or a claimed account.
  The front door (`/`) and /login both route on it. Any failure answers
  "signed-out", for the same reason `isAuthenticatedSafely` answers "no": a
  broken auth backend must never strand anyone on a redirect loop.
*/
export type VisitorState = "signed-out" | "anonymous" | "claimed";

export async function readVisitorStateSafely(): Promise<VisitorState> {
  if (!(await isAuthenticatedSafely())) {
    return "signed-out";
  }
  try {
    const identity = await fetchAuthQuery(api.auth.getCurrentUser, {});
    if (identity === null) {
      return "signed-out";
    }
    return identity.isAnonymous ? "anonymous" : "claimed";
  } catch {
    return "signed-out";
  }
}

/*
  The site URL is derivable from the cloud URL, so a missing
  NEXT_PUBLIC_CONVEX_SITE_URL is recoverable rather than fatal — one less env
  var for a deploy to get wrong. A missing cloud URL is not recoverable.
*/
function readConvexUrls(): { convexUrl: string; convexSiteUrl: string } {
  const cloudUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (cloudUrl === undefined || cloudUrl === "") {
    throw new Error("Convex is not configured (NEXT_PUBLIC_CONVEX_URL is not set).");
  }
  const siteUrl =
    process.env.NEXT_PUBLIC_CONVEX_SITE_URL ??
    cloudUrl.replace(".convex.cloud", ".convex.site");
  return { convexUrl: cloudUrl, convexSiteUrl: siteUrl };
}
