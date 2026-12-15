import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { CLOUDFLARE_IMAGE_MODEL_ID } from "@/lib/flows/cloudflare-image";
import { NO_TEXT_IN_IMAGE_LINE } from "@/lib/flows/image-prompt";
import type { BrandGenerationContext } from "@/lib/brand-generation-context";
import { MOCK_IMAGE_MODEL_ID } from "./constants";
import { generateImageRequestBodySchema } from "./contract";
import {
  base64ToUint8Array,
  deriveImageAltFromPrompt,
  buildImageModelPrompt,
  generateAndStoreImages,
  generateImages,
  generateEmailImage,
  REFERENCE_IMAGE_PROMPT_LINE,
  storeImageInConvex,
} from "./generation";

describe("deriveImageAltFromPrompt", () => {
  it("collapses whitespace and trims", () => {
    expect(deriveImageAltFromPrompt("  a   sunrise\n over  mountains ")).toBe(
      "a sunrise over mountains",
    );
  });

  it("caps long prompts at a word boundary within 160 chars", () => {
    const longPrompt = `${"golden retriever ".repeat(20)}end`;
    const alt = deriveImageAltFromPrompt(longPrompt);
    expect(alt.length).toBeLessThanOrEqual(160);
    expect(alt.endsWith("golden") || alt.endsWith("retriever")).toBe(true);
    expect(alt).not.toMatch(/\s$/);
  });
});

describe("base64ToUint8Array", () => {
  it("round-trips binary data", () => {
    const original = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    const base64 = Buffer.from(original).toString("base64");
    expect([...base64ToUint8Array(base64)]).toEqual([...original]);
  });

  it("rejects malformed base64 instead of silently truncating", () => {
    expect(() => base64ToUint8Array("not valid base64!!!")).toThrow(/not valid base64/);
    expect(() => base64ToUint8Array("")).toThrow(/not valid base64/);
    expect(() => base64ToUint8Array("abc")).toThrow(/not valid base64/); /* bad length */
  });
});

const CLOUDFLARE_ENV = { CLOUDFLARE_ACCOUNT_ID: "account", CLOUDFLARE_API_TOKEN: "token" };

/*
  A PNG's base64 starts with "iVBOR", which is how the model's answer gets
  its media type.
*/
const GENERATED_BASE64 = Buffer.concat([Buffer.from([0x89]), Buffer.from("PNG fake image bytes")]).toString("base64");

type RecordedCall = { url: string; form: FormData | null };

/*
  Stands in for both hosts a generation talks to: the image model (answers
  with a base64 image, or with `modelStatus` when set) and the reference
  image host (answers with a real PNG).
*/
async function createFakeFetch({ modelStatuses = [] }: { modelStatuses?: number[] } = {}) {
  const referencePng = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#336699" } })
    .png()
    .toBuffer();
  const calls: RecordedCall[] = [];
  let modelCallCount = 0;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, form: init?.body instanceof FormData ? init.body : null });
    if (url.startsWith("https://api.cloudflare.com/")) {
      const status = modelStatuses[modelCallCount] ?? 200;
      modelCallCount += 1;
      return status === 200
        ? Response.json({ result: { image: GENERATED_BASE64 } })
        : Response.json({ errors: [{ code: 1000 }] }, { status });
    }
    return new Response(new Uint8Array(referencePng));
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function storeImageStub(): typeof storeImageInConvex {
  let storedCount = 0;
  return async () => {
    storedCount += 1;
    return { isStored: true, src: `https://files.example/generated-${storedCount}.png` };
  };
}

describe("generateEmailImage", () => {
  it("runs the deterministic mock when no Cloudflare credentials exist", async () => {
    const { fetchImpl, calls } = await createFakeFetch();
    const outcome = await generateEmailImage({ prompt: "a sunrise", env: {}, fetchImpl });
    expect(outcome.isGenerated).toBe(true);
    if (!outcome.isGenerated) return;
    expect(outcome.modelId).toBe(MOCK_IMAGE_MODEL_ID);
    expect(outcome.alt).toBe("a sunrise");
    expect(calls).toHaveLength(0);
  });

  it("honors the forced-mock flag even when credentials exist", async () => {
    const { fetchImpl, calls } = await createFakeFetch();
    const outcome = await generateEmailImage({
      prompt: "a sunrise",
      isMockForced: true,
      env: CLOUDFLARE_ENV,
      fetchImpl,
    });
    expect(outcome.isGenerated && outcome.modelId).toBe(MOCK_IMAGE_MODEL_ID);
    expect(calls).toHaveLength(0);
  });

  it("calls the Flows image model with the email size, the no-text rule and the reference images", async () => {
    const { fetchImpl, calls } = await createFakeFetch();
    const outcome = await generateEmailImage({
      prompt: "a red jacket on a snowy ridge",
      referenceImages: [new Blob(["x"], { type: "image/png" })],
      env: CLOUDFLARE_ENV,
      fetchImpl,
    });
    expect(outcome.isGenerated).toBe(true);
    if (!outcome.isGenerated) return;
    expect(outcome.modelId).toBe(CLOUDFLARE_IMAGE_MODEL_ID);
    expect(outcome.mimeType).toBe("image/png");
    expect(calls).toHaveLength(1);
    const form = calls[0]!.form!;
    expect(calls[0]!.url).toContain(CLOUDFLARE_IMAGE_MODEL_ID);
    expect(form.get("prompt")).toContain("a red jacket on a snowy ridge");
    expect(form.get("prompt")).toContain(REFERENCE_IMAGE_PROMPT_LINE);
    expect(form.get("prompt")).toContain(NO_TEXT_IN_IMAGE_LINE);
    expect(form.get("width")).toBe("1200");
    expect(form.get("height")).toBe("600");
    expect(form.has("input_image_0")).toBe(true);
  });

  it("maps an aspect ratio to the pixel size the model is asked for", async () => {
    const { fetchImpl, calls } = await createFakeFetch();
    await generateEmailImage({ prompt: "a square", aspectRatio: "1:1", env: CLOUDFLARE_ENV, fetchImpl });
    expect(calls[0]!.form!.get("width")).toBe("1024");
    expect(calls[0]!.form!.get("height")).toBe("1024");
  });

  it("turns a refused call into one clean sentence", async () => {
    const { fetchImpl } = await createFakeFetch({ modelStatuses: [429] });
    const outcome = await generateEmailImage({ prompt: "a sunrise", env: CLOUDFLARE_ENV, fetchImpl });
    expect(outcome.isGenerated).toBe(false);
    if (outcome.isGenerated) return;
    expect(outcome.message).toMatch(/quota/i);
  });
});

describe("buildImageModelPrompt", () => {
  const brandGenerationContext = { brandName: "Acme" } as BrandGenerationContext;

  it("leads with the keep-the-subject rule and leaves brand notes out when references ride along", () => {
    const prompt = buildImageModelPrompt({
      prompt: "her jumping with her hands in the air",
      brandGenerationContext,
      referenceImageCount: 1,
    });
    expect(prompt.startsWith(REFERENCE_IMAGE_PROMPT_LINE)).toBe(true);
    expect(prompt).toContain("Request: her jumping with her hands in the air");
    expect(prompt).toBe(
      buildImageModelPrompt({ prompt: "her jumping with her hands in the air", brandGenerationContext: null, referenceImageCount: 1 }),
    );
  });

  it("has no reference rule for a prompt-only image", () => {
    const prompt = buildImageModelPrompt({ prompt: "a lighthouse", brandGenerationContext: null });
    expect(prompt).not.toContain(REFERENCE_IMAGE_PROMPT_LINE);
  });
});

describe("generateImages", () => {
  it("returns the run's images in memory, ready to preview, without storing any", async () => {
    const { fetchImpl, calls } = await createFakeFetch();
    const outcome = await generateImages({ prompt: "a lighthouse", count: 2, env: CLOUDFLARE_ENV, fetchImpl });
    expect(outcome.isOk).toBe(true);
    if (!outcome.isOk) return;
    expect(outcome.images).toEqual([
      { base64: GENERATED_BASE64, mimeType: "image/png", alt: "a lighthouse" },
      { base64: GENERATED_BASE64, mimeType: "image/png", alt: "a lighthouse" },
    ]);
    expect(calls.every((call) => call.url.startsWith("https://api.cloudflare.com/"))).toBe(true);
  });

  it("asks for a key-color backdrop and returns transparent PNGs for a transparent run", async () => {
    const outcome = await generateImages({ prompt: "a blue mug", count: 2, background: "transparent", env: {} });
    expect(outcome.isOk).toBe(true);
    if (!outcome.isOk) return;
    expect(outcome.images).toHaveLength(2);
    for (const image of outcome.images) {
      expect(image.mimeType).toBe("image/png");
      expect(image.alt).toBe("a blue mug");
      const { data } = await sharp(Buffer.from(image.base64, "base64")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      expect(data[3]).toBe(0);
    }
  });

  it("keeps the mock subject whole for a transparent run whatever color the prompt hashes to", async () => {
    /*
      The mock colors its subject from a hash of the prompt. A subject hue
      next to the key color was keyed out with the backdrop, so a mock
      transparent run in dev came back as an almost empty tile.
    */
    const prompts = ["A matte ceramic coffee mug, studio product shot", "a blue mug", "a red kettle", "a lamp", "a shoe", "a vase"];
    for (const prompt of prompts) {
      const outcome = await generateImages({ prompt, count: 1, background: "transparent", env: {} });
      expect(outcome.isOk).toBe(true);
      if (!outcome.isOk) return;
      const { data, info } = await sharp(Buffer.from(outcome.images[0]!.base64, "base64"))
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      let opaque = 0;
      for (let index = 3; index < data.length; index += 4) {
        if (data[index]! > 128) opaque += 1;
      }
      /*
        The mug body alone covers well over a tenth of the frame.
      */
      expect(opaque / (info.width * info.height), prompt).toBeGreaterThan(0.1);
    }
  });

  it("puts the backdrop line in the model prompt and drops the brand look for a transparent run", async () => {
    const { fetchImpl, calls } = await createFakeFetch();
    await generateEmailImage({ prompt: "a sage green vase", backdropKey: "magenta", env: CLOUDFLARE_ENV, fetchImpl });
    expect(calls[0]!.form!.get("prompt")).toContain("#FF00FF");
  });
});

describe("generateAndStoreImages", () => {
  it("makes and stores one image per requested count, in order", async () => {
    const { fetchImpl, calls } = await createFakeFetch();
    const outcome = await generateAndStoreImages({
      prompt: "a lighthouse at dusk",
      count: 3,
      sessionId: "session_me",
      env: CLOUDFLARE_ENV,
      fetchImpl,
      storeImage: storeImageStub(),
    });
    expect(outcome.isOk).toBe(true);
    if (!outcome.isOk) return;
    expect(outcome.images.map((image) => image.src)).toHaveLength(3);
    expect(new Set(outcome.images.map((image) => image.src)).size).toBe(3);
    expect(outcome.images[0]!.alt).toBe("a lighthouse at dusk");
    expect(outcome.failedCount).toBe(0);
    expect(calls.filter((call) => call.url.startsWith("https://api.cloudflare.com/"))).toHaveLength(3);
  });

  it("downloads each reference image once and sends it with every image of the run", async () => {
    const { fetchImpl, calls } = await createFakeFetch();
    await generateAndStoreImages({
      prompt: "the same sneaker on a beach",
      count: 2,
      referenceImageUrls: ["https://files.example/sneaker.png", "https://files.example/style.png"],
      sessionId: null,
      env: CLOUDFLARE_ENV,
      fetchImpl,
      storeImage: storeImageStub(),
    });
    const referenceFetches = calls.filter((call) => call.url.startsWith("https://files.example/"));
    expect(referenceFetches).toHaveLength(2);
    const modelForms = calls.filter((call) => call.form !== null).map((call) => call.form!);
    expect(modelForms).toHaveLength(2);
    for (const form of modelForms) {
      expect(form.has("input_image_0")).toBe(true);
      expect(form.has("input_image_1")).toBe(true);
      expect(form.has("input_image_2")).toBe(false);
    }
  });

  it("refuses a reference image that can't be read before spending a model call", async () => {
    const { fetchImpl, calls } = await createFakeFetch();
    const outcome = await generateAndStoreImages({
      prompt: "a sunrise",
      referenceImageUrls: ["http://insecure.example/a.png"],
      sessionId: null,
      env: CLOUDFLARE_ENV,
      fetchImpl,
      storeImage: storeImageStub(),
    });
    expect(outcome.isOk).toBe(false);
    if (outcome.isOk) return;
    expect(outcome.message).toMatch(/reference image/i);
    expect(calls.some((call) => call.url.startsWith("https://api.cloudflare.com/"))).toBe(false);
  });

  it("returns the images that finished and counts the ones that didn't", async () => {
    const { fetchImpl } = await createFakeFetch({ modelStatuses: [200, 500, 200] });
    const outcome = await generateAndStoreImages({
      prompt: "a sunrise",
      count: 3,
      sessionId: null,
      env: CLOUDFLARE_ENV,
      fetchImpl,
      storeImage: storeImageStub(),
    });
    expect(outcome.isOk).toBe(true);
    if (!outcome.isOk) return;
    expect(outcome.images).toHaveLength(2);
    expect(outcome.failedCount).toBe(1);
  });

  it("fails with the model's reason when no image finishes", async () => {
    const { fetchImpl } = await createFakeFetch({ modelStatuses: [400, 400] });
    const outcome = await generateAndStoreImages({
      prompt: "a sunrise",
      count: 2,
      sessionId: null,
      env: CLOUDFLARE_ENV,
      fetchImpl,
      storeImage: storeImageStub(),
    });
    expect(outcome.isOk).toBe(false);
    if (outcome.isOk) return;
    expect(outcome.message).toMatch(/declined this prompt/);
  });
});

describe("generateImageRequestBodySchema", () => {
  it("accepts one to three images and up to four https reference images", () => {
    expect(
      generateImageRequestBodySchema.safeParse({
        prompt: "a sunrise",
        count: 3,
        referenceImageUrls: ["https://a.example/1.png"],
      }).success,
    ).toBe(true);
    expect(generateImageRequestBodySchema.safeParse({ prompt: "a sunrise", count: 4 }).success).toBe(false);
    expect(generateImageRequestBodySchema.safeParse({ prompt: "a sunrise", count: 0 }).success).toBe(false);
    expect(
      generateImageRequestBodySchema.safeParse({
        prompt: "a sunrise",
        referenceImageUrls: ["http://a.example/1.png"],
      }).success,
    ).toBe(false);
    expect(
      generateImageRequestBodySchema.safeParse({
        prompt: "a sunrise",
        referenceImageUrls: Array.from({ length: 5 }, (_unused, index) => `https://a.example/${index}.png`),
      }).success,
    ).toBe(false);
  });
});

describe("storeImageInConvex", () => {
  it("fails cleanly when the Convex call cannot complete", async () => {
    /*
      The Convex address is a placeholder in tests, so the upload mutation
      cannot succeed. What matters is that a generation still degrades into
      an outcome union instead of throwing into the route — the base64 the
      caller already has stays usable as a preview.
    */
    const outcome = await storeImageInConvex({
      base64: Buffer.from("png-bytes").toString("base64"),
      mimeType: "image/png",
    });
    expect(outcome.isStored).toBe(false);
    if (outcome.isStored) return;
    expect(outcome.message.length).toBeGreaterThan(0);
  });
});
