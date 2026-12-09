import { isInsufficientScopeError, verifyBearerToken } from "better-auth/oauth2";
import {
  AUTH_ISSUER_PATH,
  FLOCK_MCP_SCOPE,
  MCP_ACCESS_TOKEN_TYPE,
  MCP_RESOURCE_PATH,
  MCP_SIGNING_ALGORITHM,
} from "@convex/authMcpConfig";

/*
  THE MCP ENDPOINT AS AN OAUTH PROTECTED RESOURCE (MCP authorization spec,
  RFC 9728 and RFC 6750).

  Flock's authorization server is Better Auth's MCP provider, running in
  Convex and served on this origin under /api/auth (convex/authMcp.ts). This
  module is the resource-server half: where clients discover that server,
  what a 401 or 403 says, and how an access token is checked before anything
  runs.

  Everything is derived from the origin the request arrived on. That cannot
  widen what is accepted: a token is only ever issued for the resources the
  authorization server lists, so a spoofed Host only makes the expected
  audience one no real token carries.
*/

export function buildMcpResourceUrl(origin: string): string {
  return `${origin}${MCP_RESOURCE_PATH}`;
}

export function buildAuthIssuer(origin: string): string {
  return `${origin}${AUTH_ISSUER_PATH}`;
}

/*
  RFC 9728 §3.1: the metadata URL for a resource with a path inserts
  /.well-known/oauth-protected-resource between host and path.
*/
export function buildResourceMetadataUrl(origin: string): string {
  return `${origin}/.well-known/oauth-protected-resource${MCP_RESOURCE_PATH}`;
}

export function buildProtectedResourceMetadata(origin: string) {
  return {
    resource: buildMcpResourceUrl(origin),
    authorization_servers: [buildAuthIssuer(origin)],
    scopes_supported: [FLOCK_MCP_SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Flock",
    resource_documentation: `${origin}/mcp/connect`,
  };
}

/*
  The WWW-Authenticate header for a refused request. Always names the
  resource metadata and the scope to ask for, so a client with no token can
  start the OAuth flow from this one response.
*/
export function buildBearerChallenge({
  origin,
  error,
  description,
}: {
  origin: string;
  error?: "invalid_token" | "insufficient_scope";
  description?: string;
}): string {
  const params = [
    `resource_metadata="${buildResourceMetadataUrl(origin)}"`,
    `scope="${FLOCK_MCP_SCOPE}"`,
  ];
  if (error !== undefined) {
    params.push(`error="${error}"`);
  }
  if (description !== undefined) {
    params.push(`error_description="${description.replace(/["\\]/g, "")}"`);
  }
  return `Bearer ${params.join(", ")}`;
}

/*
  An OAuth access token is a three-part JWT. A pasted Flock session token
  (the fallback path) is an opaque string with at most one dot (the signed
  cookie form), so the shapes never overlap.
*/
export function isJwtShaped(token: string): boolean {
  const parts = token.split(".");
  return parts.length === 3 && parts.every((part) => /^[A-Za-z0-9_-]+$/.test(part));
}

export type VerifyMcpAccessTokenResult =
  | { isOk: true; userId: string; clientId: string; scopes: string[] }
  | { isOk: false; error: "invalid_token" | "insufficient_scope"; message: string };

/*
  Checks an access token locally before any other work: signature against
  the authorization server's keys, issuer, audience (this exact resource),
  token type, expiry and the `flock` scope. The Convex-side exchange checks
  all of it again and adds the live-session check, so this is the fast,
  precise refusal rather than the only one.
*/
export async function verifyMcpAccessToken(
  token: string,
  { origin, jwksUrl }: { origin: string; jwksUrl: string },
): Promise<VerifyMcpAccessTokenResult> {
  try {
    const claims = await verifyBearerToken(token, {
      verifyOptions: {
        issuer: buildAuthIssuer(origin),
        audience: buildMcpResourceUrl(origin),
        typ: MCP_ACCESS_TOKEN_TYPE,
        algorithms: [MCP_SIGNING_ALGORITHM],
        requiredClaims: ["sub", "sid", "azp", "exp"],
      },
      requiredScopes: [FLOCK_MCP_SCOPE],
      jwksUrl,
    });
    const scopes = typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [];
    return {
      isOk: true,
      userId: String(claims.sub),
      clientId: typeof claims.azp === "string" ? claims.azp : "",
      scopes,
    };
  } catch (error) {
    if (isInsufficientScopeError(error)) {
      return {
        isOk: false,
        error: "insufficient_scope",
        message: `This connection needs the "${FLOCK_MCP_SCOPE}" scope. Connect Claude to Flock again.`,
      };
    }
    return {
      isOk: false,
      error: "invalid_token",
      message: "That access token is invalid or expired. Connect Claude to Flock again.",
    };
  }
}
