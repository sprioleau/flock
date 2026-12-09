import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { PRODUCTION_SITE_ORIGIN } from "../site-origin";
import { PROXY_CROP_PRESETS, type ProxyCropPreset } from "../image-crop/geometry";

/*
  Signed image transform URLs: /i/<params>/<signature>.

  An email's <img src> points here instead of at a baked copy, so a crop is
  an instruction rather than a new file. <params> is base64url JSON naming
  the original and the transform; <signature> is an HMAC of <params> under
  IMAGE_PROXY_SECRET. Only Flock's server can mint a URL, so the route is
  never an open proxy, and the same params always produce the same URL
  (and the same bytes), which is what lets the CDN serve every repeat.

  The secret has to stay fixed: rotating it breaks every image in every
  email already sent.
*/

export const IMAGE_PROXY_PATH_PREFIX = "/i/";

export const IMAGE_PROXY_PRESETS = PROXY_CROP_PRESETS;

export type ImageProxyPreset = ProxyCropPreset;

/*
  Output width cap: twice a 600px email column, sharp on retina screens.
*/
export const DEFAULT_PROXY_WIDTH = 1200;
const MAX_PROXY_WIDTH = 2400;
const MIN_SECRET_LENGTH = 32;

const fractionSchema = z.number().min(0).max(1);

/*
  Short keys keep URLs short: s = source, p = preset, c = [x, y, width,
  height] as fractions of the upright original, w = output width.
*/
const imageProxyParamsSchema = z
  .strictObject({
    v: z.literal(1),
    s: z.string().url(),
    p: z.enum(IMAGE_PROXY_PRESETS).optional(),
    c: z.tuple([fractionSchema, fractionSchema, z.number().gt(0).max(1), z.number().gt(0).max(1)]).optional(),
    w: z.number().int().min(1).max(MAX_PROXY_WIDTH),
  })
  .refine((params) => (params.p === undefined) !== (params.c === undefined), "Exactly one of preset or crop")
  .refine(
    (params) => params.c === undefined || (params.c[0] + params.c[2] <= 1.000001 && params.c[1] + params.c[3] <= 1.000001),
    "Crop must fit inside the image",
  );

export type ImageProxyParams = z.infer<typeof imageProxyParamsSchema>;

export type ImageProxyTransform =
  | { kind: "preset"; preset: ImageProxyPreset }
  | { kind: "crop"; x: number; y: number; width: number; height: number };

export function readImageProxySecret(): string | null {
  const secret = process.env.IMAGE_PROXY_SECRET?.trim() ?? "";
  return secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

function roundFraction(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/*
  Build params in one fixed key order with rounded numbers, so equal inputs
  always serialize (and so sign) identically.
*/
export function buildImageProxyParams({
  sourceUrl,
  transform,
  width = DEFAULT_PROXY_WIDTH,
}: {
  sourceUrl: string;
  transform: ImageProxyTransform;
  width?: number;
}): ImageProxyParams {
  const outputWidth = Math.min(Math.max(Math.round(width), 1), MAX_PROXY_WIDTH);
  if (transform.kind === "preset") {
    return { v: 1, s: sourceUrl, p: transform.preset, w: outputWidth };
  }
  return {
    v: 1,
    s: sourceUrl,
    c: [
      roundFraction(transform.x),
      roundFraction(transform.y),
      roundFraction(transform.width),
      roundFraction(transform.height),
    ],
    w: outputWidth,
  };
}

function signSegment({ segment, secret }: { segment: string; secret: string }): string {
  return createHmac("sha256", secret).update(`flock-image-proxy:v1:${segment}`).digest("base64url");
}

/*
  The absolute URL for `params` on `origin` (e.g. https://flockto.email), so
  exported HTML works wherever it is pasted.
*/
export function signImageProxyUrl({
  params,
  origin,
  secret,
}: {
  params: ImageProxyParams;
  origin: string;
  secret: string;
}): string {
  const segment = Buffer.from(JSON.stringify(params), "utf8").toString("base64url");
  const signature = signSegment({ segment, secret });
  return new URL(`${IMAGE_PROXY_PATH_PREFIX}${segment}/${signature}`, origin).toString();
}

export type VerifyImageProxyResult = { isOk: true; params: ImageProxyParams } | { isOk: false; reason: "signature" | "params" };

/*
  Check a request's two path segments. The signature is compared in
  constant time before the params are even decoded.
*/
export function verifyImageProxySegments({
  segment,
  signature,
  secret,
}: {
  segment: string;
  signature: string;
  secret: string;
}): VerifyImageProxyResult {
  const expected = Buffer.from(signSegment({ segment, secret }), "utf8");
  const received = Buffer.from(signature, "utf8");
  if (expected.byteLength !== received.byteLength || !timingSafeEqual(expected, received)) {
    return { isOk: false, reason: "signature" };
  }
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
  } catch {
    return { isOk: false, reason: "params" };
  }
  const parsed = imageProxyParamsSchema.safeParse(json);
  return parsed.success ? { isOk: true, params: parsed.data } : { isOk: false, reason: "params" };
}

export function getImageProxyTransform(params: ImageProxyParams): ImageProxyTransform {
  if (params.p !== undefined) {
    return { kind: "preset", preset: params.p };
  }
  const [x, y, width, height] = params.c ?? [0, 0, 1, 1];
  return { kind: "crop", x, y, width, height };
}

/*
  Sources the proxy will fetch: files in this deployment's Convex storage,
  and the demo brands' photos that the production site serves from
  public/demo-brands (so a demo draft's shaped photos can be cropped),
  nothing else. Outside images are copied into storage before they are
  signed, so a leaked secret still cannot turn the route into a fetcher for
  arbitrary hosts.
*/
const DEMO_BRAND_ASSET_PATH_PREFIX = "/demo-brands/";

function getIsDemoBrandAsset(source: URL): boolean {
  return source.origin === PRODUCTION_SITE_ORIGIN && source.pathname.startsWith(DEMO_BRAND_ASSET_PATH_PREFIX);
}

export function getIsAllowedProxySource({
  sourceUrl,
  convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL,
}: {
  sourceUrl: string;
  convexUrl?: string;
}): boolean {
  let source: URL;
  try {
    source = new URL(sourceUrl);
  } catch {
    return false;
  }
  if (source.protocol !== "https:" || source.username !== "" || source.password !== "") {
    return false;
  }
  if (getIsDemoBrandAsset(source)) {
    return true;
  }
  if (convexUrl === undefined || convexUrl.length === 0) {
    return false;
  }
  let convex: URL;
  try {
    convex = new URL(convexUrl);
  } catch {
    return false;
  }
  return source.host === convex.host && source.pathname.startsWith("/api/storage/");
}
