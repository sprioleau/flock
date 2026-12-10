import "server-only";
import { instrument, type McpAnalytics } from "@posthog/mcp";
import { PostHog } from "posthog-node";
import type { McpCaller } from "@/lib/mcp/caller";
import { readPostHogHost, readPostHogToken } from "./posthog-server";

/*
  PostHog MCP analytics for Flock's MCP server: one `$mcp_tool_call` per tool
  call (plus listings, `$exception` for failed calls), visible under MCP
  analytics in the PostHog project.

  A client of its own, not the shared one in ./posthog-server.ts, because
  `instrument()` labels every event its client sends as MCP analytics.
  Null when no project token is configured (tests, local runs without
  PostHog), and the server is then served uninstrumented.
*/
let client: PostHog | null | undefined;

function getMcpPostHog(): PostHog | null {
  if (client !== undefined) {
    return client;
  }
  const token = readPostHogToken();
  client = token === undefined ? null : new PostHog(token, { host: readPostHogHost() });
  return client;
}

/*
  Instruments one per-request server for the signed-in caller, so every event
  carries the same distinct id as their browser session (PostHogIdentify
  identifies people by their Flock user id). Returns the handle to flush once
  the response is done, or null when PostHog is off.
*/
export function instrumentMcpServer(server: unknown, caller: McpCaller): McpAnalytics | null {
  const posthog = getMcpPostHog();
  if (posthog === null) {
    return null;
  }
  return instrument(server, posthog, {
    identify: caller.isAnonymous ? null : { distinctId: caller.userId },
  });
}
