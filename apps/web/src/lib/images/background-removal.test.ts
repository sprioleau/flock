import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  buildBackdropPromptLine,
  isUsableCutout,
  keyOutBackground,
  pickBackdropKey,
  readImageBackdrop,
} from "./background-removal";

/*
  Synthetic product shots: a grey "shoe" with a hole through it (the gap
  between laces and collar) on a backdrop, saved as JPEG like the model's
  output so the edges carry real compression smear.
*/
async function makeShot({ backdrop, subject = "#7a7d80" }: { backdrop: string; subject?: string }) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
    <rect width="200" height="200" fill="${backdrop}"/>
    <rect x="40" y="60" width="120" height="90" rx="20" fill="${subject}"/>
    <rect x="85" y="90" width="30" height="20" fill="${backdrop}"/>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toBuffer();
}

async function readRgba(png: Buffer) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => {
    const index = (y * info.width + x) * 4;
    return { r: data[index]!, g: data[index + 1]!, b: data[index + 2]!, a: data[index + 3]! };
  };
  return { data, info, at };
}

describe("pickBackdropKey", () => {
  it("uses green unless the subject sounds green", () => {
    expect(pickBackdropKey("a grey wool sneaker")).toBe("green");
    expect(pickBackdropKey("two green espresso glasses")).toBe("magenta");
    expect(pickBackdropKey("A matcha whisk")).toBe("magenta");
    expect(pickBackdropKey("a cactus in a pot")).toBe("magenta");
  });

  it("names the key color and asks for no shadow", () => {
    expect(buildBackdropPromptLine("green")).toContain("#00FF00");
    expect(buildBackdropPromptLine("magenta")).toContain("#FF00FF");
    expect(buildBackdropPromptLine("green")).toContain("no shadow");
  });
});

describe("readImageBackdrop", () => {
  it("reads a flat white backdrop as plain and not a key color", async () => {
    const reading = await readImageBackdrop(await makeShot({ backdrop: "#ffffff" }));
    expect(reading.isPlain).toBe(true);
    expect(reading.isKeyColor).toBe(false);
  });

  it("reads the model's off-hex green as a key color", async () => {
    const reading = await readImageBackdrop(await makeShot({ backdrop: "#0de20f" }));
    expect(reading.isKeyColor).toBe(true);
    expect(reading.backdrop[1]).toBeGreaterThan(200);
  });

  it("reads a busy photo backdrop as not plain", async () => {
    const noise = Buffer.alloc(120 * 120 * 3);
    for (let index = 0; index < noise.length; index += 1) {
      noise[index] = (index * 7919) % 251;
    }
    const busy = await sharp(noise, { raw: { width: 120, height: 120, channels: 3 } }).png().toBuffer();
    expect((await readImageBackdrop(busy)).isPlain).toBe(false);
  });
});

describe("keyOutBackground", () => {
  it("makes a green backdrop transparent and keeps the subject opaque", async () => {
    const result = await keyOutBackground(await makeShot({ backdrop: "#0de20f" }));
    expect(result.method).toBe("chroma");
    const { at } = await readRgba(result.png);
    expect(at(5, 5).a).toBe(0);
    expect(at(60, 130).a).toBe(255);
    expect(isUsableCutout(result)).toBe(true);
  });

  it("clears an enclosed pocket of backdrop inside the subject", async () => {
    const { at } = await readRgba((await keyOutBackground(await makeShot({ backdrop: "#0de20f" }))).png);
    expect(at(100, 100).a).toBe(0);
  });

  it("leaves no green spill on the subject's edge pixels", async () => {
    const { data } = await readRgba((await keyOutBackground(await makeShot({ backdrop: "#0de20f" }))).png);
    let spillPixels = 0;
    for (let index = 0; index < data.length; index += 4) {
      const [red, green, blue, alpha] = [data[index]!, data[index + 1]!, data[index + 2]!, data[index + 3]!];
      if (alpha > 25 && green - Math.max(red, blue) > 30) {
        spillPixels += 1;
      }
    }
    expect(spillPixels).toBe(0);
  });

  it("keys a green subject out of a magenta backdrop without eating it", async () => {
    const result = await keyOutBackground(await makeShot({ backdrop: "#f11ac0", subject: "#4f7a3a" }));
    const { at } = await readRgba(result.png);
    expect(at(5, 5).a).toBe(0);
    expect(at(60, 130).a).toBe(255);
  });

  it("keys a plain white backdrop by color distance", async () => {
    const result = await keyOutBackground(await makeShot({ backdrop: "#ffffff" }));
    expect(result.method).toBe("solid");
    const { at } = await readRgba(result.png);
    expect(at(5, 5).a).toBe(0);
    expect(at(60, 130).a).toBe(255);
  });

  it("keeps backdrop-colored detail that does not touch the backdrop", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
      <rect width="200" height="200" fill="#ffffff"/>
      <rect x="40" y="40" width="120" height="120" fill="#202020"/>
      <rect x="95" y="95" width="4" height="4" fill="#ffffff"/>
    </svg>`;
    const { at } = await readRgba((await keyOutBackground(await sharp(Buffer.from(svg)).png().toBuffer())).png);
    expect(at(96, 96).a).toBe(255);
  });

  it("reports a cut that found no subject", async () => {
    const blank = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#0de20f" } }).png().toBuffer();
    expect(isUsableCutout(await keyOutBackground(blank))).toBe(false);
  });
});
