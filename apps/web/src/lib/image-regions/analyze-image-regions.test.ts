import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { IMAGE_ANALYSIS_VERSION } from "@convex/model/imageRegions";
import {
  analyzeImageRegions,
  imageRegionsModelSchema,
  toRegionBoxes,
  type GenerateRegions,
  type ImageRegionsModelOutput,
} from "./analyze-image-regions";

/*
  The analyser with the model mocked: what matters is how a reply and the
  image itself become the stored analysis, and that every failure is quiet.
*/

const URL_ = "https://nautical-dove-564.convex.cloud/api/storage/banner";

const REPLY: ImageRegionsModelOutput = {
  isPhoto: true,
  text: [[100, 50, 200, 950]],
  faces: [[300, 600, 500, 700]],
  logos: [],
  subjects: [[250, 550, 900, 800]],
  focus: [400, 650],
  description: "a woman holding a banner in a sunny street",
};

async function noisyJpeg({ width, height }: { width: number; height: number }): Promise<Buffer> {
  const pixels = Buffer.alloc(width * height * 3);
  for (let index = 0; index < pixels.length; index++) pixels[index] = (index * 7919 + (index >> 5) * 31) % 256;
  return await sharp(pixels, { raw: { width, height, channels: 3 } }).jpeg().toBuffer();
}

/*
  Soft color blobs on a gradient: many grey levels, almost no edges.
*/
async function colorBlobs({ width, height }: { width: number; height: number }): Promise<Buffer> {
  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><defs><filter id="b"><feGaussianBlur stdDeviation="60"/></filter><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e8d9c4"/><stop offset="1" stop-color="#c9b8a0"/></linearGradient></defs><rect width="${width}" height="${height}" fill="url(#g)"/><g filter="url(#b)"><circle cx="${width * 0.3}" cy="${height * 0.45}" r="${width * 0.18}" fill="#7a9e9f"/><circle cx="${width * 0.7}" cy="${height * 0.4}" r="${width * 0.15}" fill="#d98e5f"/></g></svg>`;
  return await sharp(Buffer.from(svg)).jpeg().toBuffer();
}

function fetchReturning(bytes: Buffer): typeof fetch {
  return vi.fn(async () => new Response(new Uint8Array(bytes), { status: 200 })) as unknown as typeof fetch;
}

async function analyze({ bytes, generate }: { bytes: Buffer; generate: GenerateRegions }) {
  return await analyzeImageRegions({
    url: URL_,
    sessionId: "session-1",
    fetchImpl: fetchReturning(bytes),
    generate,
    isAllowedSource: () => true,
    hasModelKey: true,
  });
}

describe("analyzeImageRegions", () => {
  it("turns the model's 0 to 1000 boxes into fractions of the measured image", async () => {
    const generate = vi.fn<GenerateRegions>(async () => REPLY);
    const analysis = await analyze({ bytes: await noisyJpeg({ width: 1600, height: 900 }), generate });
    expect(analysis).toMatchObject({
      width: 1600,
      height: 900,
      isPhoto: true,
      analysisVersion: IMAGE_ANALYSIS_VERSION,
      focalPoint: { x: 0.65, y: 0.4 },
    });
    expect(analysis?.regions.text).toEqual([{ x: 0.05, y: 0.1, width: expect.closeTo(0.9, 6), height: expect.closeTo(0.1, 6) }]);
    expect(analysis?.regions.faces[0]).toMatchObject({ x: 0.6, y: 0.3 });
    expect(analysis?.description).toBe("a woman holding a banner in a sunny street");
    expect(analysis?.isAnimated).toBe(false);
    expect(analysis?.palette?.length).toBeGreaterThan(0);
    expect(analysis?.palette?.[0]?.hex).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("sends the model a small copy, never the full file", async () => {
    const generate = vi.fn<GenerateRegions>(async () => REPLY);
    await analyze({ bytes: await noisyJpeg({ width: 2400, height: 1200 }), generate });
    const sent = generate.mock.calls[0]?.[0].image;
    const metadata = await sharp(sent).metadata();
    expect(Math.max(metadata.width ?? 0, metadata.height ?? 0)).toBeLessThanOrEqual(768);
  });

  it("marks soft color blobs as not a photo even when the model says it is", async () => {
    const analysis = await analyze({ bytes: await colorBlobs({ width: 800, height: 600 }), generate: async () => REPLY });
    expect(analysis?.isPhoto).toBe(false);
  });

  it("drops malformed boxes instead of failing", async () => {
    const analysis = await analyze({
      bytes: await noisyJpeg({ width: 400, height: 400 }),
      generate: async () => ({ ...REPLY, text: [[1, 2, 3], [100, 100, 100, 100], [Number.NaN, 0, 10, 10]], focus: [] }),
    });
    expect(analysis?.regions.text).toEqual([]);
    /*
      No focus point: the first subject's centre stands in.
    */
    expect(analysis?.focalPoint?.x).toBeCloseTo(0.675);
  });

  it("returns null without a model call for an address outside Flock's storage", async () => {
    const generate = vi.fn<GenerateRegions>(async () => REPLY);
    const analysis = await analyzeImageRegions({
      url: "https://elsewhere.test/a.jpg",
      sessionId: "session-1",
      generate,
      hasModelKey: true,
      fetchImpl: fetchReturning(Buffer.from("")),
    });
    expect(analysis).toBeNull();
    expect(generate).not.toHaveBeenCalled();
  });

  it("returns null when the model fails or the file is not an image", async () => {
    const failing = await analyze({
      bytes: await noisyJpeg({ width: 400, height: 400 }),
      generate: async () => {
        throw new Error("quota");
      },
    });
    expect(failing).toBeNull();
    expect(await analyze({ bytes: Buffer.from("not an image"), generate: async () => REPLY })).toBeNull();
  });
});

describe("toRegionBoxes", () => {
  it("accepts corners in either order", () => {
    expect(toRegionBoxes([[500, 800, 100, 200]])).toEqual([{ x: 0.2, y: 0.1, width: expect.closeTo(0.6, 6), height: 0.4 }]);
  });
});

describe("imageRegionsModelSchema", () => {
  it("uses no JSON Schema keyword free models refuse", () => {
    const json = JSON.stringify(z.toJSONSchema(imageRegionsModelSchema));
    for (const keyword of ["pattern", "propertyNames", "minimum", "maximum", "minItems", "maxItems"]) {
      expect(json).not.toContain(`"${keyword}"`);
    }
  });
});
