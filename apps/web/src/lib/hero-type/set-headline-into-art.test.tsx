import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { measureImageTraits } from "@/lib/image-traits/measure-image-traits";
import { fitHeadlineSize, setHeadlineIntoArt } from "./set-headline-into-art";

/*
  Synthetic art: a flat field with one subject on the right half, the way
  generate_images is asked to leave the left half clean.
*/
async function art({ fill, subjectSide = "right" }: { fill: string; subjectSide?: "left" | "right" }): Promise<Buffer> {
  const cx = subjectSide === "right" ? 960 : 320;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="${fill}"/><circle cx="${cx}" cy="360" r="200" fill="#7a4fd8"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function halfPixels(image: Buffer, side: "left" | "right"): Promise<Buffer> {
  return sharp(image).removeAlpha().extract({ left: side === "left" ? 0 : 640, top: 0, width: 640, height: 720 }).raw().toBuffer();
}

async function brightestAndDarkest(image: Buffer, side: "left" | "right"): Promise<{ max: number; min: number }> {
  const pixels = await halfPixels(image, side);
  let max = 0;
  let min = 255;
  for (let index = 0; index < pixels.length; index += 3) {
    const value = Math.round((pixels[index]! + pixels[index + 1]! + pixels[index + 2]!) / 3);
    max = Math.max(max, value);
    min = Math.min(min, value);
  }
  return { max, min };
}

describe("setHeadlineIntoArt", () => {
  it("sets large type in the clean half and leaves the art's other half untouched", async () => {
    const source = await art({ fill: "#3fd6b4" });
    const result = await setHeadlineIntoArt({ art: source, layout: { headline: "Is it AI?", eyebrow: "Free AI Detector:", side: "left" }, font: null });
    expect([result.width, result.height]).toEqual([1280, 720]);
    const traits = await measureImageTraits(result.bytes);
    expect(traits!.hasLargeType).toBe(true);
    expect(traits!.typeSide).toBe("left");
    expect((await halfPixels(result.bytes, "right")).equals(await halfPixels(source, "right"))).toBe(true);
  });

  it("sets type on the right when the art leaves the right half clean", async () => {
    const result = await setHeadlineIntoArt({ art: await art({ fill: "#3fd6b4", subjectSide: "left" }), layout: { headline: "Is it AI?", side: "right" }, font: null });
    const traits = await measureImageTraits(result.bytes);
    expect(traits!.typeSide).toBe("right");
  });

  it("sets centered type along the bottom and leaves the top of the art untouched", async () => {
    const source = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#3fd6b4"/><circle cx="640" cy="200" r="150" fill="#7a4fd8"/></svg>`)).png().toBuffer();
    const result = await setHeadlineIntoArt({ art: source, layout: { headline: "Fresh this week", side: "center", vertical: "bottom" }, font: null });
    const band = async (image: Buffer, top: number) => sharp(image).removeAlpha().extract({ left: 0, top, width: 1280, height: 360 }).raw().toBuffer();
    expect((await band(result.bytes, 0)).equals(await band(source, 0))).toBe(true);
    expect((await band(result.bytes, 360)).equals(await band(source, 360))).toBe(false);
    const traits = await measureImageTraits(result.bytes);
    expect(traits!.typeSide).toBe("center");
  });

  it("sets light type on dark art and dark type on light art", async () => {
    const dark = await setHeadlineIntoArt({ art: await art({ fill: "#0b3d36" }), layout: { headline: "Write anywhere", side: "left" }, font: null });
    const light = await setHeadlineIntoArt({ art: await art({ fill: "#e9fbf6" }), layout: { headline: "Write anywhere", side: "left" }, font: null });
    expect((await brightestAndDarkest(dark.bytes, "left")).max).toBeGreaterThan(200);
    expect((await brightestAndDarkest(light.bytes, "left")).min).toBeLessThan(60);
  });
});

describe("fitHeadlineSize", () => {
  it("sets a long headline smaller than a short one, never past three lines", () => {
    const short = fitHeadlineSize({ layout: { headline: "Is it AI?", side: "left" }, width: 1280, height: 720 });
    const long = fitHeadlineSize({ layout: { headline: "Know what reads as AI before anyone else does", side: "left" }, width: 1280, height: 720 });
    expect(long).toBeLessThan(short);
    expect(short).toBeLessThanOrEqual(144);
  });
});
