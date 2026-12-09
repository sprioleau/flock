import { createMcpHandler } from "@modelcontextprotocol/server";
import { resolveMcpCaller } from "@/lib/mcp/caller";
import { isMcpEnabled } from "@/lib/mcp/config";
import { buildBearerChallenge } from "@/lib/mcp/oauth";
import { buildFlockMcpServer } from "@/lib/mcp/server";

/*
  POST /api/mcp: Flock's MCP endpoint (Streamable HTTP, 2026-07-28 spec,
  with stateless serving for 2025-era clients).

  On by default. FLOCK_MCP_ENABLED="false" is the kill switch: every
  method then answers a plain 404 before anything else runs, as if this
  file did not exist.

  When on, the caller must send a bearer token: an OAuth access token
  issued for this resource (the normal path; Claude gets one by signing in
  through Flock), or a pasted Flock session token (the older fallback). A
  request without one gets a 401 whose WWW-Authenticate header points at the
  protected resource metadata, which is how an MCP client discovers where to
  sign in. The server is built per request around the caller, so every tool
  acts as the signed-in person and Convex enforces their access.
*/

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/*
  A brand scrape can take two minutes and a three-draft compose with
  screenshots about one more.
*/
export const maxDuration = 300;

function notFound(): Response {
  return new Response("Not found", { status: 404 });
}

/*
  A refusal in the shape MCP clients act on: 401 for a missing, invalid or
  expired token and 403 for a token without the `flock` scope, each with a
  bearer challenge naming the resource metadata (RFC 9728 §5.1, RFC 6750
  §3). A request that sent no token gets no error code, as RFC 6750 asks.
*/
function refuse(
  request: Request,
  resolved: { status: 401 | 403 | 503; message: string; error?: "invalid_token" | "insufficient_scope" },
): Response {
  if (resolved.status === 503) {
    return Response.json({ error: "unavailable", message: resolved.message }, { status: 503 });
  }
  const hasCredential = (request.headers.get("authorization") ?? "").trim().length > 0;
  const error = hasCredential ? (resolved.error ?? "invalid_token") : undefined;
  return Response.json(
    { error: error ?? "unauthorized", message: resolved.message },
    {
      status: resolved.status,
      headers: {
        "WWW-Authenticate": buildBearerChallenge({
          origin: new URL(request.url).origin,
          error,
          description: error === undefined ? undefined : resolved.message,
        }),
        "cache-control": "no-store",
      },
    },
  );
}

async function handle(request: Request): Promise<Response> {
  if (!isMcpEnabled()) {
    return notFound();
  }
  const resolved = await resolveMcpCaller(request);
  if (!resolved.isOk) {
    return refuse(request, resolved);
  }
  const origin = new URL(request.url).origin;
  const handler = createMcpHandler(() => buildFlockMcpServer({ caller: resolved.caller, origin }), {
    onerror: (error) => console.error("[mcp] request error", error),
  });
  return handler.fetch(request);
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
