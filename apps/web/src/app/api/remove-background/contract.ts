import { z } from "zod";

/*
  /api/remove-background wire contract, shared by the route and the image
  panel's Remove background field (isomorphic: Zod and types only).
*/

export const REMOVE_BACKGROUND_API_PATH = "/api/remove-background";

export const removeBackgroundRequestBodySchema = z.strictObject({
  imageUrl: z.url({ protocol: /^https?$/ }),
  /*
    Allow the paid path: when the image's backdrop is busy, the model redraws
    the subject on a key color first. Left out, a busy backdrop answers
    "needs_redraw" so the panel can ask before spending credits.
  */
  shouldAllowRedraw: z.boolean().optional(),
  /*
    The block's alt text, kept on the cutout.
  */
  alt: z.string().max(500).optional(),
  documentId: z.string().min(1).max(128).optional(),
});

export type RemoveBackgroundRequestBody = z.infer<typeof removeBackgroundRequestBodySchema>;

/*
  How the cutout was made. "keyed": the image's own plain backdrop was keyed
  out, so the subject is untouched and nothing was charged. "redrawn": the
  model redrew the subject on a key color first, so details can differ.
*/
export type RemoveBackgroundMethod = "keyed" | "redrawn";

export type RemoveBackgroundResponseBody =
  | {
      status: "done";
      method: RemoveBackgroundMethod;
      /*
        One transparent PNG, NOT stored: the panel previews it and uploads it
        only on Apply, the same as a generated image.
      */
      image: { base64: string; mimeType: "image/png"; alt: string };
      creditsCharged: number;
      remaining: number | null;
    }
  | {
      /*
        The backdrop is not plain enough to key as it is. Redrawing costs
        `credits`.
      */
      status: "needs_redraw";
      credits: number;
    };

export interface RemoveBackgroundErrorResponseBody {
  error: "invalid_request" | "unreadable_image" | "removal_failed" | "out_of_credits";
  message: string;
}
