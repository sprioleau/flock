import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import sharp from "sharp";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createGraphicFontFace, type GraphicFontFace } from "@/lib/graphics/font-face";
import type { LayeredArt } from "@/lib/graphics/layers/recipe";
import type { StoreImageInConvexInput } from "@/app/api/generate-image/generation";
import type { PictureItem } from "./reading";
import type { BandPixels } from "./tidy";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/auth-server", () => ({ fetchAuthQuery: vi.fn(), fetchAuthMutation: vi.fn() }));
vi.mock("@/lib/graphics/fonts-server", async () => {
  const { readFileSync: read } = await import("node:fs");
  const { createRequire: create } = await import("node:module");
  const bytes = read(create(import.meta.url).resolve("next/dist/compiled/@vercel/og/Geist-Regular.ttf"));
  return { loadGraphicFontFile: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
});

const { makeBackdrop } = await import("./backdrop");
const { importPicture, preparePicture } = await import("./import-picture");
const { matchType } = await import("./match-type");
const { measureColors } = await import("./measure-colors");
const { fitShape, liftLogo } = await import("./measure-shapes");
const { findUnderline, gatherTiltedPanels } = await import("./tilted-panels");

const YELLOW = "#ffc94d";
const NAVY = "#17324d";
const RED = "#e0482f";
const WIDTH = 600;

let face: GraphicFontFace;
beforeAll(() => {
  const bytes = readFileSync(createRequire(import.meta.url).resolve("next/dist/compiled/@vercel/og/Geist-Regular.ttf"));
  face = createGraphicFontFace(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
});

const words = ({ text, x, y, size, color = NAVY }: { text: string; x: number; y: number; size: number; color?: string }) => `<path d="${face.draw({ text, x, y, size, tracking: 0 })}" fill="${color}"/>`;

function drawPicture({ height, ground = YELLOW, svg }: { height: number; ground?: string; svg: string }) {
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}"><rect width="${WIDTH}" height="${height}" fill="${ground}"/>${svg}</svg>`)).removeAlpha();
}

async function readPicture(args: Parameters<typeof drawPicture>[0]): Promise<BandPixels> {
  const { data, info } = await drawPicture(args).raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

function item({ at: [x, y, width, height], pixels, ...rest }: { at: [number, number, number, number]; pixels: { height: number } } & Partial<PictureItem>): PictureItem {
  return { kind: "text", box: { x: x / WIDTH, y: y / pixels.height, width: width / WIDTH, height: height / pixels.height }, column: 0, words: "", keptBecause: null, color: null, fill: null, size: null, isBold: false, align: "left", radius: 0, font: "sans", webFont: null, description: "", ...rest };
}

describe("importing a tilted sign", () => {
  const DEGREES = -5;
  async function run({ isStored }: { isStored: boolean }) {
    const sign = `<g transform="rotate(${DEGREES} 300 150)"><rect x="110" y="90" width="380" height="120" rx="14" fill="${RED}"/>${words({ text: "20% OFF", x: 150, y: 175, size: 70, color: "#ffffff" })}</g>`;
    const prepared = await preparePicture(new Uint8Array(await drawPicture({ height: 300, svg: sign }).png().toBuffer()));
    if (!prepared.isOk) throw new Error(prepared.message);
    const saved: StoreImageInConvexInput[] = [];
    const outcome = await importPicture({
      picture: prepared.picture,
      sessionId: "s",
      readBands: async () => ({
        bands: [{ band: 1, background: YELLOW, items: [{ kind: "art", box: [240, 170, 760, 830], column: 0, words: "20% OFF", keptBecause: "tilted", color: "#ffffff", fill: RED, size: 64, isBold: false, align: "center", radius: 14, font: "sans", webFont: "Inter", description: "" }] }],
      }),
      storeCut: async () => "https://cdn.test/flat.png",
      storeImage: async (input) => {
        saved.push(input);
        return isStored ? { isStored: true, src: "https://cdn.test/layers.png" } : { isStored: false, message: "down" };
      },
    });
    if (!outcome.isOk) throw new Error(outcome.message);
    return { part: outcome.result.parts[0]!, saved };
  }

  it("comes in as layers that keep the tilt, the shape and the words", async () => {
    const { part, saved } = await run({ isStored: true });
    expect(part).toMatchObject({ isLayered: true, words: "20% OFF", src: "https://cdn.test/layers.png" });
    const art = JSON.parse(saved[0]!.registration!.graphicRecipe!) as LayeredArt;
    const text = art.layers.find((layer) => layer.type === "text");
    const shape = art.layers.find((layer) => layer.type === "shape");
    expect(text).toMatchObject({ text: "20% OFF" });
    expect(Math.abs((text?.rotation ?? 0) - DEGREES)).toBeLessThan(0.6);
    expect(Math.abs((shape?.rotation ?? 0) - DEGREES)).toBeLessThan(0.6);
    expect(Math.abs((shape?.width ?? 0) - 380)).toBeLessThan(8);
  });

  it("falls back to a flat picture when the layers can't be saved", async () => {
    const { part } = await run({ isStored: false });
    expect(part).toMatchObject({ isLayered: false, src: "https://cdn.test/flat.png" });
  });
});

describe("importing a tilted tag", () => {
  const importTag = async ({ hasRing }: { hasRing: boolean }) => {
    const ring = hasRing ? `<circle cx="141" cy="100" r="6" fill="#ffffff" stroke="${RED}" stroke-width="1.5"/>` : "";
    const tag = `<g transform="rotate(-3 300 110)"><rect x="110" y="70" width="380" height="74" rx="8" fill="#ffffff"/>${ring}${words({ text: "For the friend who is always", x: 160, y: 106, size: 20 })}${words({ text: "cold", x: 160, y: 132, size: 20 })}</g>`;
    const prepared = await preparePicture(new Uint8Array(await drawPicture({ height: 220, svg: tag }).png().toBuffer()));
    if (!prepared.isOk) throw new Error(prepared.message);
    const layers: LayeredArt["layers"] = [];
    await importPicture({
      picture: prepared.picture,
      sessionId: "s",
      readBands: async () => ({ bands: [{ band: 1, background: YELLOW, items: [{ kind: "label", box: [280, 180, 690, 820], column: 0, words: "For the friend who is always\ncold", keptBecause: "", color: NAVY, fill: "#ffffff", size: 20, isBold: false, align: "left", radius: 8, font: "sans", webFont: "Inter", description: "" }] }] }),
      storeCut: async () => "https://cdn.test/tag.png",
      storeImage: async ({ registration }) => {
        layers.push(...(JSON.parse(registration!.graphicRecipe!) as LayeredArt).layers);
        return { isStored: true, src: "https://cdn.test/layers.png" };
      },
    });
    return layers;
  };

  it("keeps the small ring the reading left out", async () => {
    const layers = await importTag({ hasRing: true });
    const dot = layers.find(({ name }) => name === "Dot");
    expect(dot!.width).toBeCloseTo(dot!.height, 5);
    expect(Math.abs(dot!.width - 14)).toBeLessThan(3);
    expect(layers.flatMap((layer) => (layer.type === "text" ? [[layer.text, Math.round(layer.size)]] : []))).toEqual([["For the friend who is always\ncold", 20]]);
  });

  it("adds no ring to a tag without one", async () => {
    const layers = await importTag({ hasRing: false });
    expect(layers.length).toBeGreaterThan(1);
    expect(layers.some(({ name }) => name === "Dot")).toBe(false);
  });
});

describe("importing a tilted note", () => {
  it("keeps each line with its own words when the boxes overlap", async () => {
    const lines = [["No more early starts and no more", 120], ["cold floors.", 148], ["See you never, Night Ferry", 192]] as const;
    const note = `<g transform="rotate(-3 300 170)"><rect x="80" y="50" width="440" height="230" fill="#ffffff"/>${lines.map(([text, y]) => words({ text, x: 120, y, size: 20 })).join("")}</g>`;
    const prepared = await preparePicture(new Uint8Array(await drawPicture({ height: 340, svg: note }).png().toBuffer()));
    if (!prepared.isOk) throw new Error(prepared.message);
    const read = { kind: "text" as const, column: 0, keptBecause: "" as const, color: NAVY, fill: "", size: 22, isBold: false, align: "left" as const, radius: 0, font: "sans" as const, webFont: "Inter", description: "" };
    const layers: LayeredArt["layers"] = [];
    await importPicture({
      picture: prepared.picture,
      sessionId: "s",
      readBands: async () => ({ bands: [{ band: 1, background: YELLOW, items: [{ ...read, box: [290, 190, 480, 750], words: `${lines[0][0]}\n${lines[1][0]}` }, { ...read, box: [440, 190, 620, 750], words: lines[2][0] }] }] }),
      storeCut: async () => "https://cdn.test/note.png",
      storeImage: async ({ registration }) => {
        layers.push(...(JSON.parse(registration!.graphicRecipe!) as LayeredArt).layers);
        return { isStored: true, src: "https://cdn.test/layers.png" };
      },
    });
    const texts = layers.flatMap((layer) => (layer.type === "text" ? [layer] : []));
    expect(texts.map(({ text, size }) => [text, Math.round(size)])).toEqual([[`${lines[0][0]}\n${lines[1][0]}`, 20], [lines[2][0], 20]]);
  });
});

describe("repairing a live reading", () => {
  const base = { kind: "text" as const, column: 0, keptBecause: "" as const, color: NAVY, fill: "", size: 20, isBold: false, align: "center" as const, radius: 0, font: "sans" as const, webFont: "Inter", description: "", words: "" };

  it("finds the paragraphs and the left edge the model missed", async () => {
    const lines = [["We roast on the harbor every single day.", 40], ["Come and say hello to all of us.", 66], ["The boats go out before the sun is up.", 112], ["Take a warm cup along with you.", 138]] as const;
    const prepared = await preparePicture(new Uint8Array(await drawPicture({ height: 200, svg: lines.map(([text, y]) => words({ text, x: 60, y, size: 20 })).join("") }).png().toBuffer()));
    if (!prepared.isOk) throw new Error(prepared.message);
    const outcome = await importPicture({ picture: prepared.picture, sessionId: "s", readBands: async () => ({ bands: [{ band: 1, background: YELLOW, items: [{ ...base, box: [80, 90, 760, 800], words: lines.map(([text]) => text).join(" ") }] }] }), storeCut: async () => "https://cdn.test/a.png" });
    if (!outcome.isOk) throw new Error(outcome.message);
    const texts = Object.values(outcome.result.document).filter((block) => block.type === "text");
    expect(texts).toHaveLength(2);
    expect(texts.every((block) => block.properties.textAlign === "left")).toBe(true);
  });

  it("leaves a small tilted tag on the photo it is stuck to", async () => {
    const pixels = await readPicture({ height: 500, svg: `<rect x="60" y="40" width="380" height="420" fill="#6b4a2f"/><g transform="rotate(6 440 160)"><rect x="350" y="138" width="180" height="44" rx="22" fill="${RED}"/>${words({ text: "just landed", x: 376, y: 167, size: 22, color: "#ffffff" })}</g>` });
    const photo = item({ at: [60, 40, 380, 420], pixels, kind: "photo", description: "A mug" });
    const tag = item({ at: [350, 128, 180, 64], pixels, kind: "label", words: "just landed", color: "#ffffff", fill: RED, size: 22 });
    const gather = (items: PictureItem[]) => gatherTiltedPanels({ items, pixels, grow: ({ box }) => box });
    expect(gather([tag])[0]?.panel).toBeDefined();
    expect(gather([photo, tag])).toMatchObject([{ kind: "photo", words: "just landed", keptBecause: "on-photo" }]);
  });
});

describe("matchType", () => {
  it("measures the size and gives each paragraph its own place", async () => {
    const lines = [["The fog rolls in before the first boat leaves,", 60], ["so we roast while the harbor is still asleep.", 88], ["Every bag goes out the same morning, and we", 136], ["write the roast date on it by hand.", 164]] as const;
    const pixels = await readPicture({ height: 220, svg: lines.map(([text, y]) => words({ text, x: 40, y, size: 20 })).join("") });
    const copy = item({ pixels, at: [40, 40, 460, 135], words: `${lines[0][0]}\n${lines[1][0]}\n\n${lines[2][0]}\n${lines[3][0]}`, size: 23, webFont: "Inter" });
    const [reading] = await matchType({ bands: [{ reading: { background: YELLOW, items: [copy] }, pixels }], loadFace: async () => face });
    expect(reading!.items.map(({ words: text, size, lineHeight }) => [text.slice(0, 9), Math.round(size!), Math.round(lineHeight! * 10) / 10])).toEqual([["The fog r", 20, 1.4], ["Every bag", 20, 1.4]]);
    const [first, second] = reading!.items.map(({ box }) => box.y * pixels.height);
    expect(second! - first!).toBeCloseTo(136 - 60, 0);
  });
});

describe("matchType with loose boxes", () => {
  it("finds the last lines a short box cut off", async () => {
    const lines = ["The fog rolls in before the first boat leaves,", "so we roast while the harbor is still asleep.", "Every bag goes out the same morning, and we", "write the roast date on it by hand."];
    const pixels = await readPicture({ height: 260, svg: lines.map((text, index) => words({ text, x: 40, y: 60 + index * 28, size: 20 })).join("") });
    const copy = item({ pixels, at: [40, 40, 460, 55], words: lines.join(" "), size: 18, webFont: "Inter" });
    const [reading] = await matchType({ bands: [{ reading: { background: YELLOW, items: [copy] }, pixels }], loadFace: async () => face });
    expect(reading!.items[0]!.size).toBe(20);
    expect(reading!.items[0]!.box.height * pixels.height).toBeCloseTo(4 * 28, -1);
  });

  it("measures a title whose box stops halfway down its last line", async () => {
    const pixels = await readPicture({ height: 200, svg: [words({ text: "Harborlight", x: 40, y: 70, size: 34 }), words({ text: "Night Ferry", x: 40, y: 110, size: 34 })].join("") });
    const title = item({ pixels, at: [40, 42, 240, 55], kind: "heading", words: "Harborlight\nNight Ferry", size: 30, webFont: "Inter" });
    const [reading] = await matchType({ bands: [{ reading: { background: YELLOW, items: [title] }, pixels }], loadFace: async () => face });
    expect(reading!.items[0]!.words).toBe("Harborlight\nNight Ferry");
    expect(Math.abs(reading!.items[0]!.size! - 34)).toBeLessThanOrEqual(1);
  });

  it("keeps two short lines in their order when their boxes sit high", async () => {
    const pixels = await readPicture({ height: 120, svg: [words({ text: "You get this because you signed up at the dock.", x: 60, y: 50, size: 16 }), words({ text: "Leave the list", x: 190, y: 72, size: 16 })].join("") });
    const items = [item({ pixels, at: [60, 36, 400, 14], words: "You get this because you signed up at the dock.", size: 16, webFont: "Inter" }), item({ pixels, at: [190, 54, 110, 16], words: "Leave the list", size: 16, webFont: "Inter" })];
    const [reading] = await matchType({ bands: [{ reading: { background: YELLOW, items }, pixels }], loadFace: async () => face });
    const [first, second] = reading!.items;
    expect((second!.box.y - first!.box.y) * pixels.height).toBeGreaterThan(15);
  });

  it("finds the line under a small link whose box sits a line high", async () => {
    const pixels = await readPicture({ height: 120, svg: [words({ text: "You get this because you signed up at the dock.", x: 60, y: 50, size: 16 }), words({ text: "Leave the list", x: 190, y: 74, size: 16 }), `<rect x="190" y="77" width="${face.measure({ text: "Leave the list", size: 16, tracking: 0 })}" height="1" fill="${NAVY}"/>`].join("") });
    const items = [item({ pixels, at: [60, 32, 400, 12], words: "You get this because you signed up at the dock.", size: 16, webFont: "Inter" }), item({ pixels, at: [188, 49, 108, 14], words: "Leave the list", size: 16, webFont: "Inter" })];
    const [reading] = await matchType({ bands: [{ reading: { background: YELLOW, items }, pixels }], loadFace: async () => face });
    expect(reading!.items[1]).toMatchObject({ isUnderlined: true, isMeasured: true });
  });

  it("finishes a title whose box ends early in its last word", async () => {
    const pixels = await readPicture({ height: 120, svg: words({ text: "A note from Marguerite", x: 60, y: 72, size: 40 }) });
    const title = item({ pixels, at: [60, 40, 320, 40], kind: "heading", words: "A note from Marguerite", size: 32, webFont: "Inter" });
    const [reading] = await matchType({ bands: [{ reading: { background: YELLOW, items: [title] }, pixels }], loadFace: async () => face });
    expect(reading!.items[0]!.size).toBeGreaterThan(38);
  });

  it("keeps small white words white next to a large pale headline", async () => {
    const pixels = await readPicture({ height: 200, ground: NAVY, svg: `${words({ text: "HALF OFF", x: 60, y: 90, size: 70, color: "#ffdcf4" })}${words({ text: "Everything ships from the dock.", x: 60, y: 150, size: 17, color: "#ffffff" })}` });
    const items = [item({ pixels, at: [60, 35, 330, 60], kind: "heading", words: "HALF OFF", size: 70, color: "#ffdcf4", isBold: true }), item({ pixels, at: [60, 134, 260, 22], words: "Everything ships from the dock.", size: 17, color: "#f8e6f4" })];
    const [reading] = measureColors([{ reading: { background: NAVY, items }, pixels }]);
    expect(reading!.items.map(({ color }) => color)).toEqual(["#ffdcf4", "#ffffff"]);
  });

  it("keeps the room around the dots between links", async () => {
    const pixels = await readPicture({ height: 100, svg: [words({ text: "Harbor", x: 200, y: 50, size: 18 }), words({ text: "·", x: 272, y: 50, size: 18 }), words({ text: "Dock", x: 288, y: 50, size: 18 }), words({ text: "·", x: 344, y: 50, size: 18 }), words({ text: "Shop", x: 360, y: 50, size: 18 })].join("") });
    const row = item({ pixels, at: [198, 32, 214, 24], words: "Harbor · Dock · Shop", size: 18, webFont: "Inter" });
    const [reading] = await matchType({ bands: [{ reading: { background: YELLOW, items: [row] }, pixels }], loadFace: async () => face });
    expect(reading!.items[0]!.words).toMatch(/^Harbor {2,}· {2,}Dock {2,}· {2,}Shop$/);
    expect(Math.abs(reading!.items[0]!.size! - 18)).toBeLessThan(2);
  });

  it("reads heavy letters in a tight box as the letters", async () => {
    const pixels = await readPicture({ height: 140, ground: NAVY, svg: `<rect x="100" y="30" width="400" height="80" fill="#ffffff"/><rect x="160" y="30" width="20" height="80" fill="${NAVY}"/><rect x="420" y="30" width="20" height="80" fill="${NAVY}"/>` });
    const [reading] = measureColors([{ reading: { background: NAVY, items: [item({ pixels, at: [100, 30, 400, 80], kind: "heading", words: "III", size: 80, color: "#fdf2f2" })] }, pixels }]);
    expect(reading!.items[0]!.color).toBe("#ffffff");
  });
});

describe("text links", () => {
  const read = async ({ hasLine }: { hasLine: boolean }) => {
    const line = hasLine ? `<rect x="40" y="65" width="${face.measure({ text: "Opening hours", size: 20, tracking: 0 })}" height="2" fill="${NAVY}"/>` : "";
    const pixels = await readPicture({ height: 120, svg: `${words({ text: "Opening hours", x: 40, y: 60, size: 20 })}${line}${words({ text: "Visit", x: 260, y: 60, size: 20 })}` });
    const links = [item({ pixels, at: [38, 42, 140, 26], kind: "button", words: "Opening hours", size: 20, webFont: "Inter" }), item({ pixels, at: [258, 42, 50, 26], kind: "button", words: "Visit", size: 23, webFont: "Inter" })];
    const [reading] = await matchType({ bands: [{ reading: { background: YELLOW, items: links }, pixels }], loadFace: async () => face });
    return reading!.items;
  };

  it("are underlined only when a line is drawn", async () => {
    expect((await read({ hasLine: false })).map(({ isUnderlined }) => isUnderlined)).toEqual([false, false]);
    expect((await read({ hasLine: true }))[0]!.isUnderlined).toBe(true);
  });

  it("in one row share a size", async () => {
    const [first, second] = await read({ hasLine: false });
    expect(second!.size).toBe(first!.size);
  });
});

describe("measureColors", () => {
  it("takes the color of the letters over the one that was guessed", async () => {
    const pixels = await readPicture({ height: 120, svg: words({ text: "Pick your morning", x: 40, y: 75, size: 48, color: RED }) });
    const [reading] = measureColors([{ reading: { background: YELLOW, items: [item({ pixels, at: [35, 30, 450, 60], kind: "heading", words: "Pick your morning", size: 48, color: "#c83a30" })] }, pixels }]);
    expect(reading!.items[0]!.color).toBe(RED);
  });
});

describe("measuring shapes", () => {
  it("fits a loose button box to its fill", async () => {
    const pixels = await readPicture({ height: 120, svg: `<rect x="200" y="30" width="200" height="56" rx="10" fill="${NAVY}"/>` });
    const { box } = fitShape({ item: item({ pixels, at: [195, 36, 212, 44], kind: "button", words: "Shop", fill: NAVY, radius: 10 }), pixels });
    expect([box.x * WIDTH, box.y * 120, box.width * WIDTH, box.height * 120].map(Math.round)).toEqual([200, 30, 200, 56]);
  });

  it("lifts a one-color logo off its ground", async () => {
    const pixels = await readPicture({ height: 100, svg: words({ text: "Harborlight", x: 200, y: 65, size: 40 }) });
    const logo = liftLogo({ item: item({ pixels, at: [190, 25, 230, 60], kind: "art", words: "Harborlight" }), pixels, behind: YELLOW })!;
    expect([...logo.data.subarray(0, 4)]).toEqual([23, 50, 77, 0]);
    expect(Math.max(...logo.data.filter((_, index) => index % 4 === 3))).toBe(255);
  });

  it("tells a line under the words from the letters", () => {
    const letters = Array.from({ length: 200 }, (_, index) => ({ u: (index * 7) % 60, v: -8 + (index % 9) }));
    const line = Array.from({ length: 60 }, (_, u) => ({ u, v: 4 }));
    expect(findUnderline({ points: [...letters, ...line], size: 16 })).toBe(4);
    expect(findUnderline({ points: letters, size: 16 })).toBeNull();
  });

  it("doesn't take the edge of a picture or a row of heavy letters for one", () => {
    const letters = Array.from({ length: 200 }, (_, index) => ({ u: (index * 7) % 60, v: -8 + (index % 9) }));
    const edge = Array.from({ length: 90 }, (_, u) => ({ u: u - 15, v: 6 }));
    const heavy = Array.from({ length: 60 }, (_, u) => ({ u, v: 4 })).filter(({ u }) => u % 10 !== 0 || u === 0);
    expect(findUnderline({ points: [...letters, ...edge], size: 16 })).toBeNull();
    expect(findUnderline({ points: [...letters, ...heavy], size: 16 })).toBeNull();
  });
});

describe("makeBackdrop", () => {
  const PHOTO = `<circle cx="300" cy="300" r="60" fill="${RED}"/>`;
  const list = (pixels: BandPixels) => [item({ pixels, at: [40, 30, 300, 50], kind: "heading", words: "First Light", size: 48 }), item({ pixels, at: [0, 200, 600, 200], kind: "photo" })];

  it("keeps the ground behind the words and drops the words and the photo", async () => {
    const wall = `<defs><linearGradient id="g"><stop offset="0" stop-color="#ffc94d"/><stop offset="1" stop-color="#c98a10"/></linearGradient></defs><rect width="600" height="400" fill="url(#g)"/>`;
    const pixels = await readPicture({ height: 400, svg: `${wall}${words({ text: "First Light", x: 40, y: 75, size: 48 })}${PHOTO}` });
    const made = makeBackdrop({ items: list(pixels), pixels, background: YELLOW })!;
    const darkest = made.data.filter((_, index) => index % 3 === 0).reduce((least, value) => Math.min(least, value), 255);
    expect(darkest).toBeGreaterThan(190);
    expect(made.data[(300 * 600 + 300) * 3 + 1]).toBeGreaterThan(150);
  });

  it("keeps the grain around a one-color logo", async () => {
    const speck = `<rect x="66" y="34" width="4" height="4" fill="#e0a93a"/>`;
    const wall = `<defs><linearGradient id="g"><stop offset="0" stop-color="#ffc94d"/><stop offset="1" stop-color="#c98a10"/></linearGradient></defs><rect width="600" height="400" fill="url(#g)"/>`;
    const pixels = await readPicture({ height: 400, svg: `${wall}${speck}${words({ text: "Harborlight", x: 60, y: 75, size: 40 })}${PHOTO}` });
    const logo = item({ pixels, at: [40, 30, 300, 60], kind: "art", words: "Harborlight" });
    const made = makeBackdrop({ items: [logo, item({ pixels, at: [0, 200, 600, 200], kind: "photo" })], pixels, background: YELLOW })!;
    const at = 36 * 600 + 68;
    expect(made.data[at * 3 + 2]).toBe(pixels.data[at * pixels.channels + 2]);
    expect(made.data.filter((_, index) => index % 3 === 0).reduce((least, value) => Math.min(least, value), 255)).toBeGreaterThan(190);
  });

  it("leaves a plain section alone", async () => {
    const pixels = await readPicture({ height: 400, svg: PHOTO });
    expect(makeBackdrop({ items: list(pixels), pixels, background: YELLOW })).toBeNull();
  });
});
