import { z } from "zod";
import { fetchAuthMutation, fetchAuthQuery } from "@/lib/auth/auth-server";
import {
  rehostBrandAsset,
  type RehostConvexCaller,
} from "@/lib/brand-kit-extraction/rehost-brand-asset";

/*
  POST /api/brand-kit/confirm-asset — copy the session kit's scanned logo or
  social card into Convex storage (brand-kit architecture §8).

  Historical name: this was the "Confirm & save" button's route. There is no
  button any more (owner, 2026-12) — the scan rehosts as soon as it saves, and
  the studio calls this route on its own for kits saved any other way
  (useAutoSaveBrandAssets) and right after a typed "Logo from an image
  address". The work itself lives in lib/brand-kit-extraction/
  rehost-brand-asset.ts, which the scan shares.

  Contract:
    request:  { sessionId: string, kind: "logo" | "socialCard" }
    response: { isOk: true, url: string }        // the durable serving URL
            | { isOk: false, message: string }   // friendly, user-facing

  The request names a KIND only. The URL is re-read from the session's kit row
  server-side; a client-supplied URL would turn this into an SSRF fetch at a
  target the client picked.
*/

const requestBodySchema = z.object({
  sessionId: z.string().min(1),
  kind: z.enum(["logo", "socialCard"]),
});

function failureResponse({ message, status }: { message: string; status: number }): Response {
  return Response.json({ isOk: false, message }, { status });
}

/*
  Authenticated throughout: brandKits and assets are both keyed by
  resolveOwnerId (convex/authIdentity.ts).
*/
const authenticatedConvex: RehostConvexCaller = {
  query: (query, args) => fetchAuthQuery(query, args),
  mutation: (mutation, args) => fetchAuthMutation(mutation, args),
};

export async function POST(request: Request) {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return failureResponse({ status: 400, message: "That request wasn't valid JSON." });
  }
  const parsedBody = requestBodySchema.safeParse(json);
  if (!parsedBody.success) {
    return failureResponse({
      status: 400,
      message: "Please tell us which brand asset to save.",
    });
  }
  const { sessionId, kind } = parsedBody.data;
  const outcome = await rehostBrandAsset({ convex: authenticatedConvex, sessionId, kind });
  return outcome.isOk
    ? Response.json({ isOk: true, url: outcome.url })
    : failureResponse({ status: outcome.status, message: outcome.message });
}
