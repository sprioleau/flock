import { GENERATE_IMAGE_MAX_PROMPT_LENGTH } from "@flock/email-sdk";
import { z } from "zod";
import {
  IMAGE_ASPECT_RATIOS,
  MAX_IMAGES_PER_GENERATION,
  MAX_REFERENCE_IMAGES_PER_GENERATION,
} from "./constants";

/*
  /api/generate-image wire contract — imported by both the route and the
  image panel's Generate with AI field (isomorphic: Zod + types only).
*/

export const GENERATE_IMAGE_API_PATH = "/api/generate-image";

export const generateImageRequestBodySchema = z.strictObject({
  prompt: z.string().trim().min(1).max(GENERATE_IMAGE_MAX_PROMPT_LENGTH),
  count: z.number().int().min(1).max(MAX_IMAGES_PER_GENERATION).optional(),
  referenceImageUrls: z
    .array(z.url({ protocol: /^https$/ }))
    .max(MAX_REFERENCE_IMAGES_PER_GENERATION)
    .optional(),
  aspectRatio: z.enum(IMAGE_ASPECT_RATIOS).optional(),
  documentId: z.string().min(1).max(128).optional(),
  /*
    "transparent" returns each image as a PNG cut out from its background.
  */
  background: z.enum(["transparent"]).optional(),
});

export type GenerateImageRequestBody = z.infer<typeof generateImageRequestBodySchema>;

export interface GenerateImageResponseBody {
  /*
    The images in the order they were made, NOT stored anywhere: the panel
    previews them from base64 and uploads only the one the person applies.
  */
  images: { base64: string; mimeType: string; alt: string }[];
  /*
    Images that didn't finish (they still cost credits, as in Flows).
  */
  failedCount: number;
  /*
    Credits left after this run; null when the person is unlimited.
  */
  remaining: number | null;
}

export interface GenerateImageErrorResponseBody {
  /*
    "out_of_credits" is the AI allowance (convex/authCredits.ts), not a failure.
  */
  error: "invalid_request" | "generation_failed" | "out_of_credits";
  message: string;
}
