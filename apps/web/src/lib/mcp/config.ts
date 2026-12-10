/*
  The switch for Flock's MCP server.

  ON by default since 1.0.0. FLOCK_MCP_ENABLED="false" is the kill switch:
  every MCP surface (the /api/mcp endpoint and the /mcp/connect page) then
  answers 404, as if it did not exist, without a code change or a revert.

  A server-only variable on purpose. Nothing in the browser decides whether
  the MCP server exists, so the value never needs to reach a client bundle.
*/
export function isMcpEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.FLOCK_MCP_ENABLED?.trim().toLowerCase() !== "false";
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
/*
  The server's version, reported to every client in serverInfo. Semantic
  versioning against the tool surface, so connected agents can trust it:

    MAJOR  a tool is removed or renamed, or its input changes in a way an
           existing call would break (a new required field, a removed one)
    MINOR  a new tool, or a new optional input
    PATCH  descriptions, messages, fixes, performance

  Every change to the tool surface also updates mcp-tool-manifest.json (the
  route test fails until it matches) and gets a CHANGELOG.md entry.
*/
export const MCP_SERVER_VERSION = "1.10.1";
