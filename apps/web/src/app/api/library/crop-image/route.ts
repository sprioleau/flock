import { ConvexError } from "convex/values";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { fetchAuthMutation } from "@/lib/auth/auth-server";
import { cropImageBytes } from "@/lib/image-crop/crop-image-bytes";
import { fetchRemoteImage } from "@/lib/remote-image-fetch";

/*
  POST /api/library/crop-image: the crop tool's save. Email clients cannot
  crop, so a crop becomes a new file: fetch the original (server-side, same
  rails as the library's From URL import), cut the region, store the result
  in Convex and register it in the session's library.

  Contract (lib/image-crop/crop-image-client codes against exactly this):
    request:  { sessionId, url, crop: { x, y, width, height } }  // fractions 0 to 1
    response: { isOk: true, url: string }
            | { isOk: false, message: string }   // friendly, user-facing
*/

const fractionSchema = z.number().min(0).max(1);

const requestBodySchema = z.object({
  sessionId: z.string().min(1),
  url: z.string().min(1),
  crop: z
    .object({
      x: fractionSchema,
      y: fractionSchema,
      width: z.number().gt(0).max(1),
      height: z.number().gt(0).max(1),
    })
    .refine((crop) => crop.x + crop.width <= 1.000001 && crop.y + crop.height <= 1.000001),
});

function failureResponse({ message, status }: { message: string; status: number }): Response {
  return Response.json({ isOk: false, message }, { status });
}

/*
  "Cropped photo.jpg" from the original's last path segment, when it has one.
*/
function deriveCroppedName(sourceUrl: URL): string {
  const lastSegment = sourceUrl.pathname.split("/").filter(Boolean).pop() ?? "";
  let decoded: string;
  try {
    decoded = decodeURIComponent(lastSegment).trim();
  } catch {
    decoded = lastSegment.trim();
  }
  return decoded.length === 0 || decoded.length > 80 ? "Cropped image" : `Cropped ${decoded}`;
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
    return failureResponse({ status: 400, message: "That crop doesn't fit inside the image." });
  }
  const { sessionId, crop } = parsedBody.data;

  const fetched = await fetchRemoteImage(parsedBody.data.url);
  if (!fetched.isOk) {
    return failureResponse({ status: 422, message: fetched.message });
  }

  let cropped: Awaited<ReturnType<typeof cropImageBytes>>;
  try {
    cropped = await cropImageBytes({ bytes: fetched.bytes, contentType: fetched.contentType, fractions: crop });
  } catch (error) {
    console.error("[library] crop-image could not read the image:", error);
    return failureResponse({ status: 422, message: "We couldn't read that image to crop it." });
  }

  try {
    const postUrl = await fetchAuthMutation(api.files.generateUploadUrl, {});
    const uploadResponse = await fetch(postUrl, {
      method: "POST",
      headers: { "Content-Type": cropped.contentType },
      body: new Blob([cropped.bytes.buffer as ArrayBuffer], { type: cropped.contentType }),
    });
    if (!uploadResponse.ok) {
      throw new Error(`Storage upload failed with status ${uploadResponse.status}`);
    }
    const { storageId } = (await uploadResponse.json()) as { storageId: Id<"_storage"> };
    const { url } = await fetchAuthMutation(api.assets.register, {
      sessionId,
      storageId,
      kind: "uploaded",
      name: deriveCroppedName(fetched.url),
      sourceUrl: fetched.url.toString(),
    });
    return Response.json({ isOk: true, url });
  } catch (error) {
    if (error instanceof ConvexError) {
      return failureResponse({ status: 409, message: String(error.data) });
    }
    console.error("[library] crop-image failed:", error);
    return failureResponse({ status: 502, message: "We couldn't save that crop right now. Please try again." });
  }
}
