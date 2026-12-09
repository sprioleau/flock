import { respondPreviewPage } from "@/lib/mcp/preview-page";

/*
  GET /p/<token>: view-only page for one draft, from a signed link an MCP
  tool handed out. Renders the draft's current state. See lib/mcp/preview-link.ts.
*/

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ token: string }> }): Promise<Response> {
  const { token } = await context.params;
  return respondPreviewPage({ token, origin: new URL(request.url).origin });
}
