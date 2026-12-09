import { serveProtectedResourceMetadata } from "@/lib/mcp/well-known";

/*
  RFC 9728 protected resource metadata for /api/mcp (lib/mcp/well-known.ts).
*/
export const dynamic = "force-dynamic";

export function GET(request: Request): Response {
  return serveProtectedResourceMetadata(request);
}
