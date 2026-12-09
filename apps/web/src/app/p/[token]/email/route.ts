import { respondPreviewEmail } from "@/lib/mcp/preview-page";

/*
  GET /p/<token>/email: the raw email HTML that the preview page frames.
*/

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }): Promise<Response> {
  const { token } = await context.params;
  return respondPreviewEmail({ token });
}
