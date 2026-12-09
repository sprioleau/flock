import { httpRouter } from "convex/server";
import { components } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { authComponent, createAuth, mcpOrigins } from "./auth";
import { exchangeMcpAccessToken } from "./authMcp";
import { MCP_CONVEX_TOKEN_PATH } from "./authMcpConfig";

/*
  Flock's HTTP router. It hosts auth and nothing else: Better Auth's
  endpoints on the Convex site domain (`*.convex.site/api/auth/*`) for
  sign-in, magic-link verification, session, JWKS and the MCP OAuth
  provider. The Next.js route at `apps/web/src/app/api/auth/[...all]/route.ts`
  proxies same-origin browser calls here so auth cookies stay first-party.

  Plus one server-to-server route, the MCP token bridge below.

  Nothing else belongs on this router: Flock's app surface is Convex
  functions plus Next route handlers, and the capability-URL model (a
  document id in the URL grants access) must not acquire an HTTP shortcut.
*/
const http = httpRouter();

authComponent.registerRoutes(http, createAuth);

function jsonNoStore(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

/*
  POST /mcp/convex-token: the MCP route's OAuth access token in, a Convex
  token for the same person out (convex/authMcp.ts explains every check).
  Called by apps/web/src/lib/mcp/caller.ts, never by a browser.
*/
http.route({
  path: MCP_CONVEX_TOKEN_PATH,
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization")?.trim() ?? "");
    const accessToken = match?.[1]?.trim() ?? "";
    if (accessToken.length === 0) {
      return jsonNoStore({ error: "invalid_token", message: "Missing access token." }, 401);
    }
    const auth = createAuth(ctx);
    const result = await exchangeMcpAccessToken(accessToken, {
      mcpOrigins,
      readJwks: async () => (await auth.api.getJwks()) as { keys: Array<Record<string, unknown>> },
      findSession: async (sessionId) =>
        (await ctx.runQuery(components.betterAuth.adapter.findOne, {
          model: "session",
          where: [{ field: "_id", value: sessionId }],
        })) as { userId: string; token: string; expiresAt: number } | null,
      findUser: async (userId) =>
        (await ctx.runQuery(components.betterAuth.adapter.findOne, {
          model: "user",
          where: [{ field: "_id", value: userId }],
        })) as { isAnonymous?: boolean | null } | null,
      hasConsent: async ({ userId, clientId }) =>
        (await ctx.runQuery(components.betterAuth.adapter.findOne, {
          model: "oauthConsent",
          where: [
            { field: "clientId", value: clientId },
            { field: "userId", value: userId },
          ],
        })) !== null,
      mintConvexToken: async (sessionToken) => {
        const minted = await auth.api
          .getConvexToken({ headers: new Headers({ authorization: `Bearer ${sessionToken}` }) })
          .catch(() => null);
        return minted?.token ?? null;
      },
      nowMs: () => Date.now(),
    });
    if (!result.isOk) {
      return jsonNoStore({ error: result.error, message: result.message }, result.status);
    }
    return jsonNoStore({ token: result.token, userId: result.userId, scopes: result.scopes });
  }),
});

export default http;
