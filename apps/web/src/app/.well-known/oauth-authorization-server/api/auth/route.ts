import { serveAuthorizationServerMetadata } from "@/lib/mcp/well-known";

/*
  RFC 8414 metadata for the issuer https://<origin>/api/auth: the path is
  inserted after /.well-known/oauth-authorization-server (lib/mcp/well-known.ts).
*/
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return serveAuthorizationServerMetadata(request, "oauth-authorization-server");
}
