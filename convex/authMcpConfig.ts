/*
  The MCP OAuth names both sides agree on: the Better Auth provider in
  convex/authMcp.ts and the MCP route in apps/web/src/lib/mcp/. Plain
  constants only, so the web app can import them without pulling Better
  Auth's server plugins into its bundle.
*/

/*
  The MCP endpoint's path. The canonical resource is the site origin plus
  this (https://flockto.email/api/mcp).
*/
export const MCP_RESOURCE_PATH = "/api/mcp";

/*
  Better Auth's base path, which is also the OAuth issuer's path
  (https://flockto.email/api/auth).
*/
export const AUTH_ISSUER_PATH = "/api/auth";

/*
  The one scope an MCP access token needs: act as the person in Flock over
  their own emails, brands and images.
*/
export const FLOCK_MCP_SCOPE = "flock";

export const MCP_LOGIN_PAGE = "/mcp/sign-in";
export const MCP_CONSENT_PAGE = "/mcp/consent";

/*
  Where the MCP route trades an access token for a Convex token, on the
  Convex site domain (convex/http.ts). Outside /api/auth on purpose: it is a
  server-to-server bridge, not a Better Auth endpoint.
*/
export const MCP_CONVEX_TOKEN_PATH = "/mcp/convex-token";

/*
  Access tokens are RFC 9068 JWTs signed RS256 (the algorithm the existing
  Convex signing key already uses).
*/
export const MCP_ACCESS_TOKEN_TYPE = "at+jwt";
export const MCP_SIGNING_ALGORITHM = "RS256";
