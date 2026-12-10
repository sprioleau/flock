import { buildDividerImageUrl, describeDivider, dividerSpecSchema } from "@flock/email-sdk";
import { ConvexError } from "convex/values";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { fetchAuthMutation } from "@/lib/auth/auth-server";
import { renderDividerPng } from "@/lib/dividers/render-divider-png";

/*
  POST /api/dividers/save: the divider editor's "Save to Content Studio".
  Draws the divider exactly as the email shows it and stores the PNG in the
  session's library, so the same picture can be dropped into any image
  block later. The email itself keeps pointing at /d/v1/<spec>.png, which
  draws the same bytes.

    request:  { sessionId, spec }
    response: { isOk: true, url } | { isOk: false, message }
*/

const requestBodySchema = z.object({
  sessionId: z.string().min(1),
  spec: dividerSpecSchema,
});

function failureResponse({ message, status }: { message: string; status: number }): Response {
  return Response.json({ isOk: false, message }, { status });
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
    return failureResponse({ status: 400, message: "That divider's settings aren't valid." });
  }
  const { sessionId, spec } = parsedBody.data;
  try {
    const bytes = await renderDividerPng(spec);
    const postUrl = await fetchAuthMutation(api.files.generateUploadUrl, {});
    const uploadResponse = await fetch(postUrl, {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: new Blob([bytes.buffer as ArrayBuffer], { type: "image/png" }),
    });
    if (!uploadResponse.ok) {
      throw new Error(`Storage upload failed with status ${uploadResponse.status}`);
    }
    const { storageId } = (await uploadResponse.json()) as { storageId: Id<"_storage"> };
    const name = describeDivider(spec);
    const { url } = await fetchAuthMutation(api.assets.register, {
      sessionId,
      storageId,
      kind: "generated",
      name,
      prompt: `Section divider: ${name.toLowerCase()}, ${spec.topColor} into ${spec.bottomColor}`,
      alt: "",
      sourceUrl: buildDividerImageUrl(spec),
    });
    return Response.json({ isOk: true, url });
  } catch (error) {
    if (error instanceof ConvexError) {
      return failureResponse({ status: 409, message: String(error.data) });
    }
    console.error("[dividers] save failed:", error);
    return failureResponse({ status: 502, message: "We couldn't save that divider right now. Please try again." });
  }
}
