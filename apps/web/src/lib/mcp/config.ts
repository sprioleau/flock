/*
  The switch for Flock's MCP server.

  OFF unless FLOCK_MCP_ENABLED is exactly "true". Off means every MCP surface
  (the /api/mcp endpoint and the /mcp/connect page) answers 404, as if it did
  not exist. That is what lets this ship to production dark: the code is
  deployed, nothing reaches it until the variable is set.

  A server-only variable on purpose. Nothing in the browser decides whether
  the MCP server exists, so the value never needs to reach a client bundle.
*/
export function isMcpEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.FLOCK_MCP_ENABLED === "true";
}

/*
  Better Auth names its cookies `<prefix>.session_token`, and adds the
  `__Secure-` prefix when the site is served over https. convex/auth.ts sets
  the prefix to "flock_auth".
*/
export const SESSION_COOKIE_NAMES = [
  "flock_auth.session_token",
  "__Secure-flock_auth.session_token",
] as const;

export const MCP_SERVER_NAME = "flock";
export const MCP_SERVER_VERSION = "0.1.0";
