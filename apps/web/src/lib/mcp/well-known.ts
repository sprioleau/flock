import "server-only";
import { handler as authHandler } from "@/lib/auth/auth-server";
import { isMcpEnabled } from "./config";
import { buildProtectedResourceMetadata } from "./oauth";

/*
  The discovery documents an MCP client reads before it signs in, served
  from Flock's own origin at the RFC-defined .well-known paths.

  Protected resource metadata (RFC 9728) is built here: it describes this
  Next app's /api/mcp. Authorization server metadata (RFC 8414) and OpenID
  discovery belong to Better Auth, which lives on the Convex site domain,
  so those are forwarded through the same proxy as every /api/auth call.
  That keeps the issuer they report on this origin.

  Public, cacheable for a few minutes and readable cross-origin: browser
  based MCP clients (the MCP Inspector) fetch these too. No credentials are
  ever involved, so the wildcard origin is safe.
*/

const DISCOVERY_HEADERS = {
  "access-control-allow-origin": "*",
  "cache-control": "public, max-age=300",
};

function notFound(): Response {
  return new Response("Not found", { status: 404 });
}

export function serveProtectedResourceMetadata(request: Request): Response {
  if (!isMcpEnabled()) {
    return notFound();
  }
  return Response.json(buildProtectedResourceMetadata(new URL(request.url).origin), {
    headers: DISCOVERY_HEADERS,
  });
}

/*
  Better Auth serves both documents under its base path
  (/api/auth/.well-known/...). The request is re-addressed there on this
  origin and sent through the auth proxy, which forwards the browser-facing
  origin so the issuer matches.
*/
export async function serveAuthorizationServerMetadata(
  request: Request,
  document: "oauth-authorization-server" | "openid-configuration",
): Promise<Response> {
  if (!isMcpEnabled()) {
    return notFound();
  }
  const origin = new URL(request.url).origin;
  const upstream = await authHandler.GET(
    new Request(`${origin}/api/auth/.well-known/${document}`, {
      headers: { accept: "application/json" },
    }),
  );
  const body = await upstream.text();
  return new Response(body, {
    status: upstream.status,
    headers: {
      ...DISCOVERY_HEADERS,
      "content-type": upstream.headers.get("content-type") ?? "application/json",
    },
  });
}
