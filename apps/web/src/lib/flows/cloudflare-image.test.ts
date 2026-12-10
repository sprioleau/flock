import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  buildCloudflareImageForm,
  generateCloudflareImage,
  prepareReferenceImage,
  readCloudflareImageConfig,
} from "./cloudflare-image";

const config = { accountId: "account", apiToken: "token" };

function respondWith(response: Response): typeof fetch {
  return (async () => response) as unknown as typeof fetch;
}

describe("buildCloudflareImageForm", () => {
  it("names reference images the way the model expects and sends at most four", () => {
    const images = Array.from({ length: 5 }, () => new Blob(["x"], { type: "image/png" }));
    const form = buildCloudflareImageForm({ prompt: "A jacket in the snow", referenceImages: images });
    expect(form.get("prompt")).toBe("A jacket in the snow");
    expect(form.has("input_image_0")).toBe(true);
    expect(form.has("input_image_3")).toBe(true);
    expect(form.has("input_image_4")).toBe(false);
  });
});

describe("prepareReferenceImage", () => {
  it("shrinks a large image to fit under the model's 512 pixel limit", async () => {
    const large = await sharp({
      create: { width: 2000, height: 1000, channels: 3, background: "#cc3300" },
    })
      .png()
      .toBuffer();
    const blob = await prepareReferenceImage({
      url: "https://example.com/big.png",
      fetchImpl: respondWith(new Response(new Uint8Array(large))),
    });
    const metadata = await sharp(new Uint8Array(await blob.arrayBuffer())).metadata();
    expect(metadata.width).toBeLessThan(512);
    expect(metadata.height).toBeLessThan(512);
  });

  it("reads a public http link over https", async () => {
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#ff0000" } }).png().toBuffer();
    const seen: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      seen.push(String(input));
      return new Response(new Uint8Array(png), { status: 200 });
    }) as typeof fetch;
    await prepareReferenceImage({ url: "http://www.example.com/logo.jpg", fetchImpl });
    expect(seen).toEqual(["https://www.example.com/logo.jpg"]);
  });

  it("refuses links that are not https", async () => {
    await expect(prepareReferenceImage({ url: "http://10.0.0.1/a.png" })).rejects.toThrow(/https/);
  });
});

describe("generateCloudflareImage", () => {
  it("returns the image from a successful answer", async () => {
    const outcome = await generateCloudflareImage({
      config,
      form: new FormData(),
      fetchImpl: respondWith(Response.json({ result: { image: "iVBORw0KGgo=" }, success: true })),
    });
    expect(outcome).toEqual({ isGenerated: true, base64: "iVBORw0KGgo=", mimeType: "image/png" });
  });

  it("tries once more when the safety check flags an ordinary result", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return calls === 1
        ? Response.json({ success: false, errors: [{ code: 3030, message: "flagged" }] }, { status: 400 })
        : Response.json({ result: { image: "iVBORw0KGgo=" }, success: true });
    }) as unknown as typeof fetch;
    const outcome = await generateCloudflareImage({ config, form: new FormData(), fetchImpl });
    expect(calls).toBe(2);
    expect(outcome).toMatchObject({ isGenerated: true });
  });

  it("explains a refused token in plain words", async () => {
    const outcome = await generateCloudflareImage({
      config,
      form: new FormData(),
      fetchImpl: respondWith(new Response("no", { status: 401 })),
    });
    expect(outcome).toMatchObject({ isGenerated: false, message: expect.stringMatching(/token/) });
  });
});

describe("readCloudflareImageConfig", () => {
  it("is missing until both the account id and the token are set", () => {
    expect(readCloudflareImageConfig({ CLOUDFLARE_ACCOUNT_ID: "a" })).toBeNull();
    expect(readCloudflareImageConfig({ CLOUDFLARE_ACCOUNT_ID: "a", CLOUDFLARE_API_TOKEN: "t" })).toEqual({
      accountId: "a",
      apiToken: "t",
    });
  });
});
