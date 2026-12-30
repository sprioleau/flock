import { storeImageInConvex } from "@/app/api/generate-image/generation";
import { chargeCreditForRequest } from "@/lib/auth/credits";
import { MOCK_MODEL_HEADER } from "@/lib/chat-contract";
import { importPicture, preparePicture } from "@/lib/picture-import/import-picture";
import { MAX_PICTURE_BYTES } from "@/lib/picture-import/limits";
import type { PictureImportResult } from "@/lib/picture-import/report";
import { getSessionIdFromCookieHeader } from "@/lib/session-cookie";

/*
  POST /api/picture-import/preview: read a PNG or JPEG of an email (the raw
  bytes as the body) and answer with an editable draft plus the list of
  parts that stayed pictures. No draft is saved: the dialog does that once
  the person confirms.

    200 PictureImportResult
    4xx { message }

  Costs one credit, charged once the picture is known to be readable. The
  cut-outs go to storage but not to the asset library, so a preview nobody
  keeps doesn't clutter it. Pictures with layers do join the library, because
  that is where their layers are kept.
*/

export const runtime = "nodejs";
export const maxDuration = 90;

function failure(status: number, message: string): Response {
  return Response.json({ message }, { status });
}

export async function POST(request: Request): Promise<Response> {
  const sessionId = getSessionIdFromCookieHeader(request.headers.get("cookie"));
  if (sessionId === null) {
    return failure(401, "Open the studio first, then import your picture.");
  }
  const tooLarge = () => failure(413, "That picture is larger than 10 MB. Save a smaller copy and try again.");
  if (Number(request.headers.get("content-length") ?? "0") > MAX_PICTURE_BYTES) {
    return tooLarge();
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_PICTURE_BYTES) {
    return tooLarge();
  }
  const prepared = await preparePicture(bytes);
  if (!prepared.isOk) {
    return failure(422, prepared.message);
  }
  const isMockRun = request.headers.get(MOCK_MODEL_HEADER) === "1" || !process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  const charge = await chargeCreditForRequest({ request, isMockRun });
  if (!charge.isAllowed) {
    return failure(429, charge.message);
  }
  const outcome = await importPicture({
    picture: prepared.picture,
    sessionId,
    ...(isMockRun ? { readBands: null } : {}),
    storeCut: async ({ bytes: cut, contentType }) => {
      const stored = await storeImageInConvex({ base64: Buffer.from(cut).toString("base64"), mimeType: contentType });
      return stored.isStored ? stored.src : null;
    },
    storeImage: storeImageInConvex,
  });
  return outcome.isOk ? Response.json(outcome.result satisfies PictureImportResult) : failure(422, outcome.message);
}
