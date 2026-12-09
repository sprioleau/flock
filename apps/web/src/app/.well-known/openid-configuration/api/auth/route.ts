import { serveAuthorizationServerMetadata } from "@/lib/mcp/well-known";

/*
  OpenID discovery for the issuer https://<origin>/api/auth, at the
  path-inserted location MCP clients try after RFC 8414
  (lib/mcp/well-known.ts).
*/
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return serveAuthorizationServerMetadata(request, "openid-configuration");
}
