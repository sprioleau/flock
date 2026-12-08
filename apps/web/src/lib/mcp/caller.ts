import "server-only";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@convex/_generated/api";
import { SESSION_COOKIE_NAMES } from "./config";

/*
  WHO IS CALLING the MCP server, settled once per HTTP request.

  The credential is a Flock session token, sent as `Authorization: Bearer`.
  It is the same token the browser holds in its sign-in cookie, so the MCP
  caller is exactly the person signed in to Flock, with exactly their
  access: no second account, no service identity, no new table.

  From it we ask Convex's own auth endpoint for a short-lived Convex token,
  the same exchange every Next route does through `getToken()`. Convex then
  verifies that token on every query and mutation, so ownership checks in
  Convex (brand kits, assets, canvases) see the real user.

  This is the development slice's credential. The production path replaces
  how the session token is obtained (OAuth through Better Auth 1.7), not
  what happens after: everything below this function stays.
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

export type ResolveMcpCallerResult =
  | { isOk: true; caller: McpCaller }
  | { isOk: false; status: 401 | 503; message: string };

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

export async function resolveMcpCaller(request: Request): Promise<ResolveMcpCallerResult> {
  const sessionToken = readBearerToken(request);
  if (sessionToken === null) {
    return {
      isOk: false,
      status: 401,
      message: "Missing Flock token. Get one at /mcp/connect while signed in to Flock.",
    };
  }
  const urls = readConvexUrls();
  if (urls === null) {
    return { isOk: false, status: 503, message: "Flock's database is not configured on this server." };
  }
  const convexToken = await exchangeForConvexToken({
    convexSiteUrl: urls.convexSiteUrl,
    sessionToken,
  }).catch(() => null);
  if (convexToken === null) {
    return {
      isOk: false,
      status: 401,
      message: "That Flock token is invalid or expired. Get a new one at /mcp/connect.",
    };
  }
  const convex = new ConvexHttpClient(urls.convexUrl);
  convex.setAuth(convexToken);
  const user = await convex.query(api.auth.getCurrentUser, {}).catch(() => null);
  if (user === null) {
    return {
      isOk: false,
      status: 401,
      message: "That Flock token is invalid or expired. Get a new one at /mcp/connect.",
    };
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
