import { createMcpHandler } from "@modelcontextprotocol/server";
import type { McpAnalytics } from "@posthog/mcp";
import { after } from "next/server";
import { resolveMcpCaller } from "@/lib/mcp/caller";
import { isMcpEnabled } from "@/lib/mcp/config";
import { buildBearerChallenge } from "@/lib/mcp/oauth";
import { buildFlockMcpServer } from "@/lib/mcp/server";
import { instrumentMcpServer } from "@/lib/observability/posthog-mcp";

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
  const instrumented: McpAnalytics[] = [];
  const handler = createMcpHandler(
    () => {
      const server = buildFlockMcpServer({ caller: resolved.caller, origin });
      const analytics = instrumentMcpServer(server, resolved.caller);
      if (analytics !== null) {
        instrumented.push(analytics);
      }
      return server;
    },
    { onerror: (error) => console.error("[mcp] request error", error) },
  );
  const response = await handler.fetch(request);
  return flushMcpAnalyticsWhenSent(response, instrumented);
}

/*
  A serverless instance can be frozen once the response is done, so the MCP
  analytics events this request captured have to be flushed before then. A
  tool call's event is captured only when its handler finishes, which for a
  streamed (SSE) response is after `handler.fetch` has returned, so the flush
  waits for the body to finish (PostHog's documented pattern) and runs from
  Next's `after`. `flush()` never rejects. Outside a request scope (tests)
  `after` throws; the flush then runs unscheduled.
*/
function flushMcpAnalyticsWhenSent(response: Response, instrumented: McpAnalytics[]): Response {
  if (instrumented.length === 0) {
    return response;
  }
  const flush = async (): Promise<void> => {
    await Promise.all(instrumented.map((analytics) => analytics.flush()));
  };
  let sent: Promise<unknown> = Promise.resolve();
  let served = response;
  if (response.body !== null) {
    const { readable, writable } = new TransformStream();
    // The client may disconnect mid-stream; flush either way.
    sent = response.body.pipeTo(writable).catch(() => undefined);
    served = new Response(readable, response);
  }
  const flushWhenSent = (): Promise<void> => sent.then(flush);
  try {
    after(flushWhenSent);
  } catch {
    void flushWhenSent();
  }
  return served;
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
