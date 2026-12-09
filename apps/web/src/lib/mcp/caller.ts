import "server-only";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@convex/_generated/api";
import { MCP_CONVEX_TOKEN_PATH } from "@convex/authMcpConfig";
import { SESSION_COOKIE_NAMES } from "./config";
import { isJwtShaped, verifyMcpAccessToken } from "./oauth";

/*
  WHO IS CALLING the MCP server, settled once per HTTP request.

  Two credentials are accepted, both as `Authorization: Bearer`:

  1. An OAuth access token (the main path). Claude gets it by connecting to
     the endpoint URL and signing in through Flock's MCP OAuth provider
     (convex/authMcp.ts). It is checked here (signature, issuer, audience,
     expiry, scope) and then traded at the Convex bridge for a short-lived
     Convex token; the bridge also checks the approving session is live.
  2. A Flock session token (the fallback for setups made before OAuth). It
     is the token the browser holds in its sign-in cookie, exchanged at
     Convex's own auth endpoint, the same exchange every Next route does
     through `getToken()`.

  Either way the result is a Convex token for exactly the signed-in person,
  and Convex verifies it on every query and mutation, so ownership checks in
  Convex (brand kits, assets, canvases) see the real user.
*/

export interface McpCaller {
  /*
    A Convex client already carrying the caller's verified token.
  */
  convex: ConvexHttpClient;
  userId: string;
  email: string | null;
  name: string | null;
  isAnonymous: boolean;
  /*
    The legacy session id Convex functions still take. With auth on, Convex
    resolves the owner from the verified token and ignores this; it is the
    user id so it is stable across calls.
  */
  sessionId: string;
}

export type McpAuthError = "invalid_token" | "insufficient_scope";

export type ResolveMcpCallerResult =
  | { isOk: true; caller: McpCaller }
  | { isOk: false; status: 401 | 403 | 503; message: string; error?: McpAuthError };

/*
  The bearer token, or null. Exported for tests.
*/
export function readBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (header === null) {
    return null;
  }
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (match === null) {
    return null;
  }
  const token = match[1]?.trim() ?? "";
  return token.length > 0 ? token : null;
}

/*
  The cookie header Better Auth reads the session from. Both names are sent
  because which one applies depends on whether the auth server thinks it is
  served over https, which this side cannot see. Exported for tests.
*/
export function buildSessionCookieHeader(sessionToken: string): string {
  const value = encodeURIComponent(decodeURIComponentSafely(sessionToken));
  return SESSION_COOKIE_NAMES.map((name) => `${name}=${value}`).join("; ");
}

function decodeURIComponentSafely(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function readConvexUrls(): { convexUrl: string; convexSiteUrl: string } | null {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (convexUrl === undefined || convexUrl.length === 0) {
    return null;
  }
  const convexSiteUrl =
    process.env.NEXT_PUBLIC_CONVEX_SITE_URL ?? convexUrl.replace(".convex.cloud", ".convex.site");
  return { convexUrl, convexSiteUrl };
}

async function exchangeForConvexToken({
  convexSiteUrl,
  sessionToken,
}: {
  convexSiteUrl: string;
  sessionToken: string;
}): Promise<string | null> {
  const response = await fetch(`${convexSiteUrl}/api/auth/convex/token`, {
    headers: {
      cookie: buildSessionCookieHeader(sessionToken),
      accept: "application/json",
    },
    cache: "no-store",
  });
  if (!response.ok) {
    return null;
  }
  const body = (await response.json().catch(() => null)) as { token?: unknown } | null;
  return typeof body?.token === "string" && body.token.length > 0 ? body.token : null;
}

async function exchangeAccessTokenForConvexToken({
  convexSiteUrl,
  accessToken,
}: {
  convexSiteUrl: string;
  accessToken: string;
}): Promise<{ token: string } | { status: 401 | 403; message: string; error: McpAuthError }> {
  const response = await fetch(`${convexSiteUrl}${MCP_CONVEX_TOKEN_PATH}`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
    cache: "no-store",
  });
  const body = (await response.json().catch(() => null)) as
    | { token?: unknown; error?: unknown; message?: unknown }
    | null;
  if (response.ok && typeof body?.token === "string" && body.token.length > 0) {
    return { token: body.token };
  }
  const isScopeError = response.status === 403 && body?.error === "insufficient_scope";
  return {
    status: isScopeError ? 403 : 401,
    error: isScopeError ? "insufficient_scope" : "invalid_token",
    message:
      typeof body?.message === "string" && body.message.length > 0
        ? body.message
        : "That access token is invalid or expired. Connect Claude to Flock again.",
  };
}

const MISSING_CREDENTIAL_MESSAGE =
  "Sign in to use Flock. Add this URL to Claude as a custom connector and it will ask you to sign in.";
const EXPIRED_SESSION_TOKEN_MESSAGE =
  "That Flock token is invalid or expired. Connect again from /mcp/connect.";

/*
  Turns a credential into a Convex token, or says why not.
*/
async function resolveConvexToken({
  credential,
  origin,
  urls,
}: {
  credential: string;
  origin: string;
  urls: { convexUrl: string; convexSiteUrl: string };
}): Promise<{ token: string } | { status: 401 | 403; message: string; error: McpAuthError }> {
  if (isJwtShaped(credential)) {
    const verified = await verifyMcpAccessToken(credential, {
      origin,
      jwksUrl: `${urls.convexSiteUrl}/api/auth/jwks`,
    });
    if (!verified.isOk) {
      return {
        status: verified.error === "insufficient_scope" ? 403 : 401,
        error: verified.error,
        message: verified.message,
      };
    }
    return exchangeAccessTokenForConvexToken({ convexSiteUrl: urls.convexSiteUrl, accessToken: credential }).catch(
      () => ({ status: 401 as const, error: "invalid_token" as const, message: EXPIRED_SESSION_TOKEN_MESSAGE }),
    );
  }
  const convexToken = await exchangeForConvexToken({
    convexSiteUrl: urls.convexSiteUrl,
    sessionToken: credential,
  }).catch(() => null);
  if (convexToken === null) {
    return { status: 401, error: "invalid_token", message: EXPIRED_SESSION_TOKEN_MESSAGE };
  }
  return { token: convexToken };
}

export async function resolveMcpCaller(request: Request): Promise<ResolveMcpCallerResult> {
  const credential = readBearerToken(request);
  if (credential === null) {
    return { isOk: false, status: 401, message: MISSING_CREDENTIAL_MESSAGE };
  }
  const urls = readConvexUrls();
  if (urls === null) {
    return { isOk: false, status: 503, message: "Flock's database is not configured on this server." };
  }
  const resolved = await resolveConvexToken({ credential, origin: new URL(request.url).origin, urls });
  if (!("token" in resolved)) {
    return { isOk: false, status: resolved.status, error: resolved.error, message: resolved.message };
  }
  const convex = new ConvexHttpClient(urls.convexUrl);
  convex.setAuth(resolved.token);
  const user = await convex.query(api.auth.getCurrentUser, {}).catch(() => null);
  if (user === null) {
    return { isOk: false, status: 401, error: "invalid_token", message: EXPIRED_SESSION_TOKEN_MESSAGE };
  }
  return {
    isOk: true,
    caller: {
      convex,
      userId: user.id,
      email: typeof user.email === "string" && user.email.length > 0 ? user.email : null,
      name: typeof user.name === "string" && user.name.length > 0 ? user.name : null,
      isAnonymous: user.isAnonymous,
      sessionId: user.id,
    },
  };
}
