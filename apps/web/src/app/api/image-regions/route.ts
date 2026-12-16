import { after } from "next/server";
import { z } from "zod";
import { fetchAuthMutation, fetchAuthQuery } from "@/lib/auth/auth-server";
import { MOCK_MODEL_HEADER } from "@/lib/chat-contract";
import { analyzeAndStoreImageRegions, createImageRegionsStore } from "@/lib/image-regions/store-image-regions";
import { getSessionIdFromCookieHeader } from "@/lib/session-cookie";

/*
  POST /api/image-regions { urls } — analyse the caller's images that have
  no safe zone yet (lib/image-regions). Fired and forgotten by the editor:
  after an upload, and lazily for older images the first time the agent
  considers cropping them. Answers 202 at once; the work runs after the
  response, and the results reach the editor through its library query.

  Only the caller's own images are analysed (Convex filters the list), at
  most a few per request, from the shared model budget. No credit is
  charged: the analysis is Flock's housekeeping, not something the person
  asked for, and it happens once per file.
*/

const MAX_URLS = 12;

const requestBodySchema = z.object({ urls: z.array(z.string().url().max(2000)).min(1).max(MAX_URLS) });

export async function POST(request: Request): Promise<Response> {
  const sessionId = getSessionIdFromCookieHeader(request.headers.get("cookie"));
  if (sessionId === null) {
    return Response.json({ isAccepted: false }, { status: 401 });
  }
  const parsedBody = requestBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsedBody.success) {
    return Response.json({ isAccepted: false }, { status: 400 });
  }
  if (request.headers.get(MOCK_MODEL_HEADER) !== null) {
    return Response.json({ isAccepted: false }, { status: 202 });
  }
  const store = createImageRegionsStore({ sessionId, query: fetchAuthQuery, mutation: fetchAuthMutation });
  after(async () => {
    await analyzeAndStoreImageRegions({ urls: parsedBody.data.urls, sessionId, store });
  });
  return Response.json({ isAccepted: true }, { status: 202 });
}
