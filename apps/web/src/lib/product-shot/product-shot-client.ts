import { z } from "zod";
import {
  PRODUCT_SHOT_SIZE_IDS,
  PRODUCT_SHOT_STYLE_IDS,
  type ProductShotSizeId,
  type ProductShotStyleId,
} from "./presets";

/*
  POST /api/library/product-shot wire contract (isomorphic: Zod + fetch),
  shared by the route and the library / brand-kit buttons.
*/

export const PRODUCT_SHOT_API_PATH = "/api/library/product-shot";

export const productShotRequestBodySchema = z.strictObject({
  sessionId: z.string().min(1).max(128),
  url: z.string().min(1).max(4096),
  style: z.enum(PRODUCT_SHOT_STYLE_IDS).optional(),
  size: z.enum(PRODUCT_SHOT_SIZE_IDS).optional(),
  documentId: z.string().min(1).max(128).optional(),
});

export type ProductShotRequestBody = z.infer<typeof productShotRequestBodySchema>;

export type RequestProductShotResult =
  | { isOk: true; url: string; styleId: ProductShotStyleId }
  | { isOk: false; message: string };

const GENERIC_FAILURE_MESSAGE = "We couldn't make that product shot. Please try again.";

export async function requestProductShot({
  sessionId,
  url,
  style,
  size,
  documentId,
  fetchImpl = fetch,
}: {
  sessionId: string;
  url: string;
  style?: ProductShotStyleId;
  size?: ProductShotSizeId;
  documentId?: string;
  fetchImpl?: typeof fetch;
}): Promise<RequestProductShotResult> {
  const body: ProductShotRequestBody = {
    sessionId,
    url,
    ...(style === undefined ? {} : { style }),
    ...(size === undefined ? {} : { size }),
    ...(documentId === undefined ? {} : { documentId }),
  };
  try {
    const response = await fetchImpl(PRODUCT_SHOT_API_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => null)) as
      | { isOk: true; url: string; styleId: ProductShotStyleId }
      | { isOk: false; message?: string }
      | null;
    if (payload === null || !payload.isOk) {
      return { isOk: false, message: payload?.message ?? GENERIC_FAILURE_MESSAGE };
    }
    return { isOk: true, url: payload.url, styleId: payload.styleId };
  } catch {
    return { isOk: false, message: GENERIC_FAILURE_MESSAGE };
  }
}
