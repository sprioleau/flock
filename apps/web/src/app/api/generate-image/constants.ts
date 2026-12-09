import { FLOW_RUN_CREDIT_COST } from "@flock/flows";

/*
  /api/generate-image configuration constants.

  Image blocks generate on the same model Flows uses: FLUX.2 klein on
  Cloudflare Workers AI (lib/flows/cloudflare-image.ts). Without
  CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN, or with the x-flock-mock
  header, the deterministic mock runs instead and costs nothing.
*/

/*
  Model id reported in logs when the deterministic mock generator is used.
*/
export const MOCK_IMAGE_MODEL_ID = "flock-mock-image-model";

/*
  Aspect ratios accepted by the route. Each maps to a pixel size the model
  accepts (256 to 1920 on each side).
*/
export const IMAGE_ASPECT_RATIOS = ["2:1", "1:1", "3:4", "4:3", "9:16", "16:9"] as const;

export type ImageAspectRatio = (typeof IMAGE_ASPECT_RATIOS)[number];

export const IMAGE_SIZE_BY_ASPECT_RATIO: Record<ImageAspectRatio, { width: number; height: number }> = {
  "2:1": { width: 1200, height: 600 },
  "1:1": { width: 1024, height: 1024 },
  "3:4": { width: 900, height: 1200 },
  "4:3": { width: 1200, height: 900 },
  "9:16": { width: 720, height: 1280 },
  "16:9": { width: 1280, height: 720 },
};

/*
  Email hero proportions, the same default Flows uses.
*/
export const DEFAULT_IMAGE_ASPECT_RATIO: ImageAspectRatio = "2:1";

/*
  One press of Generate makes one to three images.
*/
export const MAX_IMAGES_PER_GENERATION = 3;

/*
  Reference images that ride along with the prompt (the model takes four).
*/
export const MAX_REFERENCE_IMAGES_PER_GENERATION = 4;

/*
  Credits per generated image: the same price as a Flows Generate image run.
*/
export const IMAGE_GENERATION_CREDIT_COST = FLOW_RUN_CREDIT_COST.generate;
