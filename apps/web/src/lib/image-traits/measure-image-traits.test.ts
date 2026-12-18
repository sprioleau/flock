import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { colorDistance } from "@/lib/image-regions/image-palette";
import { measureImageTraits } from "./measure-image-traits";

/*
  Synthetic images only: solid SVG shapes for designed graphics, seeded
  noise for a photograph, so every case is reproducible and no brand's
  picture is committed.
*/

const SIZE = 400;

async function fromSvg(body: string, { format = "png" as "png" | "jpeg" } = {}): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}">${body}</svg>`;
  const image = sharp(Buffer.from(svg));
  return format === "jpeg" ? image.flatten({ background: "#ffffff" }).jpeg({ quality: 82 }).toBuffer() : image.png().toBuffer();
}

const PINK = "#f4c6d0";

function pinkBackground(): string {
  return `<rect width="${SIZE}" height="${SIZE}" fill="${PINK}"/>`;
}

/*
  A busy photograph: two crossing gradients under per-pixel noise from an
  LCG's high bits, edge to edge.
*/
async function busyPhoto(): Promise<Buffer> {
  const pixels = Buffer.alloc(SIZE * SIZE * 3);
  let seed = 12345;
  function next(): number {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return (seed >>> 16) & 0xff;
  }
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const offset = (y * SIZE + x) * 3;
      pixels[offset] = Math.min(255, Math.max(0, Math.round((x / SIZE) * 180) + next() - 128 + 40));
      pixels[offset + 1] = Math.min(255, Math.max(0, Math.round((y / SIZE) * 160) + next() - 128 + 50));
      pixels[offset + 2] = Math.min(255, Math.max(0, 90 + next() - 128));
    }
  }
  return sharp(pixels, { raw: { width: SIZE, height: SIZE, channels: 3 } }).jpeg({ quality: 85 }).toBuffer();
}

/*
  Rows of narrow strokes: what a line of large letters looks like to an
  edge counter, without depending on a font being installed.
*/
function lettering({ top, height, strokeWidth, gap }: { top: number; height: number; strokeWidth: number; gap: number }): string {
  const strokes: string[] = [];
  for (let x = 40; x + strokeWidth < SIZE - 40; x += strokeWidth + gap) {
    strokes.push(`<rect x="${x}" y="${top}" width="${strokeWidth}" height="${height}" fill="#1b1b1b"/>`);
  }
  return strokes.join("");
}

describe("measureImageTraits", () => {
  it("reads a flat cut-out on a solid color as a flat graphic, one subject, contrasting, with no text", async () => {
    const image = await fromSvg(`${pinkBackground()}<circle cx="200" cy="210" r="110" fill="#1f5a3a"/>`, { format: "jpeg" });
    const traits = await measureImageTraits(image);
    expect(traits).not.toBeNull();
    expect(traits!.rendering).toBe("flat-graphic");
    expect(traits!.framing).toBe("cut-out-solid");
    expect(colorDistance(traits!.backgroundHex!, PINK)).toBeLessThan(6);
    expect(traits!.subjectCount).toBe(1);
    expect(traits!.subjectBackgroundRelation).toBe("contrasting");
    expect(traits!.colorCount).toBeLessThanOrEqual(4);
    expect(traits!.hasLikelyText).toBe(false);
  });

  it("reads a busy full-bleed photograph as a photo, full-bleed, and not as flat color or a cut-out", async () => {
    const traits = await measureImageTraits(await busyPhoto());
    expect(traits!.rendering).toBe("photo");
    expect(traits!.framing).toBe("full-bleed");
    expect(traits!.backgroundHex).toBeNull();
    expect(traits!.subjectCount).toBeNull();
    expect(traits!.subjectBackgroundRelation).toBeNull();
    expect(traits!.hasLikelyText).toBe(false);
  });

  it("sees a subject dressed in the background's own color as tonal", async () => {
    const figure = [
      `<rect x="120" y="150" width="160" height="230" rx="40" fill="#e3a3b3"/>`,
      `<circle cx="200" cy="110" r="45" fill="#c98f74"/>`,
    ].join("");
    const traits = await measureImageTraits(await fromSvg(`${pinkBackground()}${figure}`));
    expect(traits!.framing).toBe("cut-out-solid");
    expect(traits!.subjectCount).toBe(1);
    expect(traits!.subjectBackgroundRelation).toBe("tonal");
  });

  it("counts two separate subjects", async () => {
    const shapes = `<circle cx="110" cy="200" r="70" fill="#1f5a3a"/><circle cx="290" cy="200" r="70" fill="#283c8c"/>`;
    const traits = await measureImageTraits(await fromSvg(`${pinkBackground()}${shapes}`));
    expect(traits!.subjectCount).toBe(2);
  });

  it("reads a transparent background as a transparent cut-out", async () => {
    const traits = await measureImageTraits(await fromSvg(`<circle cx="200" cy="200" r="120" fill="#283c8c"/>`));
    expect(traits!.framing).toBe("cut-out-transparent");
    expect(traits!.backgroundHex).toBeNull();
    expect(traits!.subjectCount).toBe(1);
  });

  it("reads a smoothly shaded sphere as a smooth render, not flat color and not a photo", async () => {
    const sphere = [
      `<defs><radialGradient id="g" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stop-color="#ffffff"/><stop offset="0.5" stop-color="#5a7be0"/><stop offset="1" stop-color="#0b1440"/></radialGradient></defs>`,
      `<circle cx="200" cy="200" r="160" fill="url(#g)"/>`,
    ].join("");
    const traits = await measureImageTraits(await fromSvg(`${pinkBackground()}${sphere}`));
    expect(traits!.rendering).toBe("smooth-render");
    expect(traits!.framing).toBe("cut-out-solid");
  });

  it("finds large type baked into a flat image", async () => {
    const words = lettering({ top: 60, height: 60, strokeWidth: 9, gap: 7 }) + lettering({ top: 150, height: 60, strokeWidth: 9, gap: 7 });
    const traits = await measureImageTraits(await fromSvg(`${pinkBackground()}${words}`));
    expect(traits!.hasLikelyText).toBe(true);
    expect(traits!.hasLargeType).toBe(true);
    expect(traits!.rendering).toBe("flat-graphic");
  });

  it("does not take a row of three products for text", async () => {
    const products = [90, 200, 310].map((cx) => `<circle cx="${cx}" cy="200" r="45" fill="#1f5a3a"/>`).join("");
    const traits = await measureImageTraits(await fromSvg(`${pinkBackground()}${products}`));
    expect(traits!.hasLikelyText).toBe(false);
    expect(traits!.subjectCount).toBe(3);
  });

  it("marks an image that is only a color fill as plain", async () => {
    const traits = await measureImageTraits(await fromSvg(pinkBackground()));
    expect(traits!.framing).toBe("plain");
  });

  it("does not take a small crisp wordmark for a photograph", async () => {
    const strokes = Array.from({ length: 14 }, (_, index) => `<rect x="${90 + index * 15}" y="18" width="8" height="32" rx="3" fill="#1c1c1c"/>`).join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="314" height="68"><rect width="314" height="68" fill="#f5f5f5"/><circle cx="34" cy="34" r="30" fill="#027e6f"/><circle cx="34" cy="34" r="16" fill="none" stroke="#ffffff" stroke-width="7"/>${strokes}</svg>`;
    const traits = await measureImageTraits(await sharp(Buffer.from(svg)).png().toBuffer());
    expect(traits!.rendering).not.toBe("photo");
  });

  it("says which half of the picture the type sits in", async () => {
    const strokes = (top: number) => Array.from({ length: 10 }, (_, index) => `<rect x="${30 + index * 15}" y="${top}" width="9" height="50" fill="#1b1b1b"/>`).join("");
    const art = `<circle cx="300" cy="200" r="70" fill="#5a7be0"/>`;
    const traits = await measureImageTraits(await fromSvg(`<rect width="${SIZE}" height="${SIZE}" fill="#2ee0c0"/>${strokes(90)}${strokes(170)}${art}`));
    expect(traits!.hasLargeType).toBe(true);
    expect(traits!.typeSide).toBe("left");
  });

  it("returns null for bytes that are not an image", async () => {
    expect(await measureImageTraits(Buffer.from("not an image"))).toBeNull();
  });
});
