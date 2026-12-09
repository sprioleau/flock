import { ConvexError } from "convex/values";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { fetchAuthMutation } from "@/lib/auth/auth-server";
import { fetchRemoteImage } from "@/lib/remote-image-fetch";

/*
  POST /api/library/import-image — the Asset Library's "From URL" import:
  REHOST an external image into Convex blob storage so the library row (and
  anything inserted from it) serves from OUR storage URL, never the external
  one. Same server-side rails as the brand-kit confirm-asset route: the
  external fetch must happen here (client fetch = CORS), then the shipped
  upload-URL flow (files.generateUploadUrl → POST bytes → assets.register).

  Contract (LibraryPanel codes against exactly this):
    request:  { sessionId: string, url: string, kind?: "uploaded" | "logo" }
    response: { isOk: true, url: string }        // the durable Convex URL
            | { isOk: false, message: string }   // friendly, user-facing

  Guards live in lib/remote-image-fetch (shared with the crop route).
*/

const requestBodySchema = z.object({
  sessionId: z.string().min(1),
  url: z.string().min(1),
  /*
    Which library shelf the copy lands on. Only these two: a logo block's
    From URL files its image as a logo, everything else as an upload.
  */
  kind: z.enum(["uploaded", "logo"]).default("uploaded"),
});

function failureResponse({ message, status }: { message: string; status: number }): Response {
  return Response.json({ isOk: false, message }, { status });
}

/*
  Display name from the URL's last path segment, when it has one.
*/
function deriveAssetName(importUrl: URL): string | null {
  const lastSegment = importUrl.pathname.split("/").filter(Boolean).pop() ?? "";
  let decoded: string;
  try {
    decoded = decodeURIComponent(lastSegment).trim();
  } catch {
    decoded = lastSegment.trim();
  }
  return decoded.length === 0 ? null : decoded;
}

export async function POST(request: Request) {

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return failureResponse({ status: 400, message: "That request wasn't valid JSON." });
  }
  const parsedBody = requestBodySchema.safeParse(json);
  if (!parsedBody.success) {
    return failureResponse({ status: 400, message: "Please provide an image URL to import." });
  }
  const { sessionId, kind } = parsedBody.data;

  const fetched = await fetchRemoteImage(parsedBody.data.url);
  if (!fetched.isOk) {
    return failureResponse({ status: 422, message: fetched.message });
  }
  const { url: importUrl, bytes, contentType } = fetched;

  try {
    /*
      Authenticated: `assets.register` is keyed by resolveOwnerId, so the
      import must present the caller's token or it files the image under the
      legacy session id while the library reads under the verified identity.
    */

    /*
      2. Upload — the shipped server-side pattern (generate-image route).
    */
    const postUrl = await fetchAuthMutation(api.files.generateUploadUrl, {});
    const uploadResponse = await fetch(postUrl, {
      method: "POST",
      headers: { "Content-Type": contentType },
      body: new Blob([bytes.buffer as ArrayBuffer], { type: contentType }),
    });
    if (!uploadResponse.ok) {
      throw new Error(`Storage upload failed with status ${uploadResponse.status}`);
    }
    const { storageId } = (await uploadResponse.json()) as { storageId: Id<"_storage"> };

    /*
      3. Register into the session's library (Content Studio Stage S seam) —
      the row's `url` is the durable Convex serving URL; the external origin
      is provenance only (sourceUrl), never served from.
    */
    const assetName = deriveAssetName(importUrl);
    const { url } = await fetchAuthMutation(api.assets.register, {
      sessionId,
      storageId,
      kind,
      ...(assetName === null ? {} : { name: assetName }),
      sourceUrl: importUrl.toString(),
    });
    return Response.json({ isOk: true, url });
  } catch (error) {
    if (error instanceof ConvexError) {
      return failureResponse({ status: 409, message: String(error.data) });
    }
    console.error("[library] import-image failed:", error);
    return failureResponse({
      status: 502,
      message: "We couldn't import that image right now. Please try again.",
    });
  }
}
