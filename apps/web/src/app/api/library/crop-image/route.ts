import { ConvexError } from "convex/values";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { fetchAuthMutation } from "@/lib/auth/auth-server";
import { cropImageBytes } from "@/lib/image-crop/crop-image-bytes";
import {
  buildImageProxyParams,
  getIsAllowedProxySource,
  IMAGE_PROXY_PRESETS,
  readImageProxySecret,
  signImageProxyUrl,
} from "@/lib/image-proxy/image-proxy-url";
import { fetchRemoteImage } from "@/lib/remote-image-fetch";

/*
  POST /api/library/crop-image: the crop tool's save. Email clients cannot
  crop, so the image the email shows must already be cut. Two ways:

  - Proxy (when IMAGE_PROXY_SECRET is set): answer with a signed /i/ URL
    that crops on request and is cached on the CDN. The original must live
    in Flock's Convex storage, so an outside original is copied into the
    library first. Nothing is cut here, so Apply is near instant.
  - Bake (no secret, e.g. before the secret is configured): fetch the
    original, cut the region with sharp and store the result in the library.

  Contract (lib/image-crop/crop-image-client codes against exactly this):
    request:  { sessionId, url, crop: { x, y, width, height }, preset? }  // fractions 0 to 1
    response: { isOk: true, url: string }
            | { isOk: false, message: string }   // friendly, user-facing
  `preset` (e.g. "1:1") says the crop is that ratio's largest centered
  region; the proxy URL then carries the preset instead of the rectangle.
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
  preset: z.enum(IMAGE_PROXY_PRESETS).optional(),
});

function failureResponse({ message, status }: { message: string; status: number }): Response {
  return Response.json({ isOk: false, message }, { status });
}

/*
  "photo.jpg" from the URL's last path segment, when it has a usable one.
*/
function deriveFileName(sourceUrl: URL): string | null {
  const lastSegment = sourceUrl.pathname.split("/").filter(Boolean).pop() ?? "";
  let decoded: string;
  try {
    decoded = decodeURIComponent(lastSegment).trim();
  } catch {
    decoded = lastSegment.trim();
  }
  return decoded.length === 0 || decoded.length > 80 ? null : decoded;
}

/*
  Store bytes in Convex and register them in the session's library;
  returns the file's durable URL. Throws on failure.
*/
async function storeInLibrary({
  sessionId,
  bytes,
  contentType,
  name,
  sourceUrl,
}: {
  sessionId: string;
  bytes: Uint8Array;
  contentType: string;
  name: string;
  sourceUrl: string;
}): Promise<string> {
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
  const { url } = await fetchAuthMutation(api.assets.register, {
    sessionId,
    storageId,
    kind: "uploaded",
    name,
    sourceUrl,
  });
  return url;
}

function saveFailure(error: unknown): Response {
  if (error instanceof ConvexError) {
    return failureResponse({ status: 409, message: String(error.data) });
  }
  console.error("[library] crop-image failed:", error);
  return failureResponse({ status: 502, message: "We couldn't save that crop right now. Please try again." });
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
  const { sessionId, crop, preset } = parsedBody.data;

  const proxySecret = readImageProxySecret();
  if (proxySecret !== null) {
    let sourceUrl = parsedBody.data.url.trim();
    if (!getIsAllowedProxySource({ sourceUrl })) {
      const fetched = await fetchRemoteImage(sourceUrl);
      if (!fetched.isOk) {
        return failureResponse({ status: 422, message: fetched.message });
      }
      try {
        sourceUrl = await storeInLibrary({
          sessionId,
          bytes: fetched.bytes,
          contentType: fetched.contentType,
          name: deriveFileName(fetched.url) ?? "Imported image",
          sourceUrl: fetched.url.toString(),
        });
      } catch (error) {
        return saveFailure(error);
      }
    }
    const params = buildImageProxyParams({
      sourceUrl,
      transform: preset === undefined ? { kind: "crop", ...crop } : { kind: "preset", preset },
    });
    const url = signImageProxyUrl({ params, origin: new URL(request.url).origin, secret: proxySecret });
    return Response.json({ isOk: true, url });
  }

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
    const fileName = deriveFileName(fetched.url);
    const url = await storeInLibrary({
      sessionId,
      bytes: cropped.bytes,
      contentType: cropped.contentType,
      name: fileName === null ? "Cropped image" : `Cropped ${fileName}`,
      sourceUrl: fetched.url.toString(),
    });
    return Response.json({ isOk: true, url });
  } catch (error) {
    return saveFailure(error);
  }
}
