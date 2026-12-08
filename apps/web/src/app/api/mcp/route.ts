import { createMcpHandler } from "@modelcontextprotocol/server";
import { resolveMcpCaller } from "@/lib/mcp/caller";
import { isMcpEnabled } from "@/lib/mcp/config";
import { buildFlockMcpServer } from "@/lib/mcp/server";

/*
  POST /api/mcp: Flock's MCP endpoint (Streamable HTTP, 2026-07-28 spec,
  with stateless serving for 2025-era clients).

  Dark by default. Without FLOCK_MCP_ENABLED=true every method answers a
  plain 404 before anything else runs, so production behaves exactly as if
  this file did not exist.

  With it on, the caller must send their Flock session token as a bearer
  token. The server is built per request around that caller, so every tool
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

async function handle(request: Request): Promise<Response> {
  if (!isMcpEnabled()) {
    return notFound();
  }
  const resolved = await resolveMcpCaller(request);
  if (!resolved.isOk) {
    return Response.json(
      { error: resolved.status === 401 ? "unauthorized" : "unavailable", message: resolved.message },
      {
        status: resolved.status,
        headers:
          resolved.status === 401
            ? { "WWW-Authenticate": `Bearer realm="flock", error="invalid_token"` }
            : undefined,
      },
    );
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
