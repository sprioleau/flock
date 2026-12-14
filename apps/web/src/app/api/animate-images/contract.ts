import { z } from "zod";
import {
  ANIMATION_FITS,
  MAX_ANIMATION_FRAMES,
  MAX_FRAME_MS,
  MIN_ANIMATION_FRAMES,
  MIN_FRAME_MS,
} from "@/lib/images/animation-limits";

/*
  /api/animate-images wire contract, shared by the route and the image
  panel's Animate field (isomorphic: Zod and types only).
*/

export const ANIMATE_IMAGES_API_PATH = "/api/animate-images";

export const animateImagesRequestBodySchema = z.strictObject({
  frameUrls: z.array(z.url({ protocol: /^https?$/ })).min(MIN_ANIMATION_FRAMES).max(MAX_ANIMATION_FRAMES),
  frameMs: z.number().int().min(MIN_FRAME_MS).max(MAX_FRAME_MS),
  shouldLoop: z.boolean().optional(),
  fit: z.enum(ANIMATION_FITS).optional(),
  alt: z.string().max(500).optional(),
});

export type AnimateImagesRequestBody = z.infer<typeof animateImagesRequestBodySchema>;

export interface AnimateImagesResponseBody {
  /*
    The GIF, NOT stored: the panel previews it and uploads it only on Apply.
  */
  image: { base64: string; mimeType: "image/gif"; alt: string };
  width: number;
  height: number;
  bytes: number;
}

export interface AnimateImagesErrorResponseBody {
  error: "invalid_request" | "unreadable_image" | "animation_failed";
  message: string;
}
