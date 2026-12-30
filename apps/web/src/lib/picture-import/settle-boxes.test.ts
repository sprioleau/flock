import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import sharp from "sharp";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createGraphicFontFace, type GraphicFontFace } from "@/lib/graphics/font-face";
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

const { findOutline } = await import("./find-outline");
const { importPicture, preparePicture } = await import("./import-picture");
const { matchType } = await import("./match-type");
const { settleBoxes, settleSign, splitHeading } = await import("./settle-boxes");

const YELLOW = "#ffc94d";
const NAVY = "#17324d";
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
  return { kind: "text", box: { x: x / WIDTH, y: y / pixels.height, width: width / WIDTH, height: height / pixels.height }, column: 0, words: "", keptBecause: null, color: null, fill: null, size: null, isBold: false, align: "left", radius: 0, font: "sans", webFont: "Inter", description: "", ...rest };
}

describe("splitHeading", () => {
  const draw = (last: number) => readPicture({ height: 220, svg: `${words({ text: "Harborlight", x: 120, y: 70, size: 50 })}${words({ text: "Night Ferry", x: 120, y: 125, size: 50 })}${words({ text: "and a free mug", x: 130, y: 165, size: last })}` });

  it("sets a small line under a headline apart from it", async () => {
    const pixels = await draw(16);
    const title = item({ pixels, at: [110, 25, 300, 150], kind: "heading", words: "Harborlight\nNight Ferry\nand a free mug", size: 50, isBold: true });
    const [first, second] = splitHeading({ item: title, items: [title], pixels });
    expect(first).toMatchObject({ kind: "heading", words: "Harborlight\nNight Ferry" });
    expect(second).toMatchObject({ kind: "text", words: "and a free mug", isBold: false });
  });

  it("keeps lines of one size together", async () => {
    const pixels = await readPicture({ height: 220, svg: [words({ text: "Harborlight", x: 120, y: 70, size: 50 }), words({ text: "Ferry", x: 120, y: 125, size: 50 })].join("") });
    const title = item({ pixels, at: [110, 25, 300, 120], kind: "heading", words: "Harborlight\nFerry", size: 50 });
    expect(splitHeading({ item: title, items: [title], pixels })).toEqual([title]);
  });

  it("does not take the top of the next line for a small one", async () => {
    const pixels = await readPicture({ height: 220, svg: [words({ text: "Harborlight", x: 120, y: 70, size: 34 }), words({ text: "Night Ferry", x: 120, y: 110, size: 34 }), words({ text: "Pick from twelve", x: 120, y: 145, size: 20 })].join("") });
    const title = item({ pixels, at: [110, 60, 300, 60], kind: "heading", words: "Harborlight\nNight Ferry", size: 34 });
    const copy = item({ pixels, at: [110, 135, 300, 20], words: "Pick from twelve", size: 20 });
    expect(splitHeading({ item: title, items: [title, copy], pixels })).toEqual([title]);
  });
});

describe("settleSign", () => {
  const button = { kind: "button" as const, words: "30% OFF", color: "#ffffff", fill: "#1c3a57", size: 70, isBold: true };

  it("makes large words with no shape behind them a headline", async () => {
    const pixels = await readPicture({ height: 160, ground: NAVY, svg: words({ text: "30% OFF", x: 150, y: 105, size: 70, color: "#ffc6f0" }) });
    expect(settleSign({ item: item({ pixels, at: [120, 40, 360, 80], ...button }), pixels, background: NAVY })).toMatchObject({ kind: "heading", fill: null });
  });

  it("keeps a real button", async () => {
    const pixels = await readPicture({ height: 160, svg: `<rect x="120" y="40" width="360" height="80" rx="12" fill="${NAVY}"/>${words({ text: "30% OFF", x: 150, y: 105, size: 60, color: "#ffffff" })}` });
    const real = item({ pixels, at: [120, 40, 360, 80], ...button });
    expect(settleSign({ item: real, pixels, background: YELLOW })).toEqual(real);
  });
});

describe("settleBoxes", () => {
  it("starts a video below the portrait and title that lie across its top", async () => {
    const pixels = await readPicture({ height: 400, svg: "" });
    const portrait = item({ pixels, at: [18, 24, 50, 28], kind: "photo", radius: 999 });
    const title = item({ pixels, at: [80, 34, 300, 14], words: "Hello from the dock", size: 18 });
    const video = item({ pixels, at: [0, 45, 600, 355], kind: "photo" });
    const [round, , wide] = settleBoxes({ items: [portrait, title, video], pixels });
    expect(round!.box.height * 400).toBeCloseTo(50, 5);
    expect(wide!.box.y * 400).toBeGreaterThanOrEqual((round!.box.y + round!.box.height) * 400 - 0.001);
    expect((wide!.box.y + wide!.box.height) * 400).toBeCloseTo(400, 5);
  });

  it("leaves words that belong on a photo there", async () => {
    const pixels = await readPicture({ height: 400, svg: "" });
    const items = [item({ pixels, at: [0, 20, 600, 380], kind: "photo" }), item({ pixels, at: [80, 100, 300, 40], kind: "heading", words: "Night Ferry", size: 40 })];
    expect(settleBoxes({ items, pixels })).toEqual(items);
  });
});

describe("a label inside a thin line", () => {
  const ring = `<rect x="150.5" y="40.5" width="299" height="35" rx="8" fill="none" stroke="#e0482f" stroke-width="1"/>`;
  const getText = () => words({ text: "Dock list only", x: 235, y: 64, size: 18, color: "#ffffff" });
  const label = { kind: "label" as const, words: "Dock list only", color: "#ffffff", size: 18, radius: 8 };

  it("is found from a loose box", async () => {
    const pixels = await readPicture({ height: 120, ground: NAVY, svg: ring + getText() });
    const found = findOutline({ item: item({ pixels, at: [146, 44, 310, 30], ...label }), pixels });
    expect(found.outline).toEqual({ size: 1, color: "#e0482f" });
    expect([found.box.x * WIDTH, found.box.y * 120, found.box.width * WIDTH, found.box.height * 120].map(Math.round)).toEqual([150, 40, 300, 36]);
  });

  it("is not made up when there is no line", async () => {
    const pixels = await readPicture({ height: 120, ground: NAVY, svg: getText() });
    expect(findOutline({ item: item({ pixels, at: [146, 44, 310, 30], ...label }), pixels }).outline).toBeUndefined();
  });

  it("comes in as live words with a border", async () => {
    const prepared = await preparePicture(new Uint8Array(await drawPicture({ height: 120, ground: NAVY, svg: ring + getText() }).png().toBuffer()));
    if (!prepared.isOk) throw new Error(prepared.message);
    const outcome = await importPicture({ picture: prepared.picture, sessionId: "s", storeCut: async () => "https://cdn.test/a.png", readBands: async () => ({ bands: [{ band: 1, background: NAVY, items: [{ kind: "label", box: [350, 245, 640, 755], column: 0, words: "Dock list only", keptBecause: "", color: "#ffffff", fill: "transparent", size: 18, isBold: false, align: "center", radius: 8, font: "sans", webFont: "Inter", description: "" }] }] }) });
    if (!outcome.isOk) throw new Error(outcome.message);
    const column = Object.values(outcome.result.document).find((block) => block.type === "column");
    expect(column!.properties).toMatchObject({ borderSize: 1, borderColor: "#e0482f", borderRadius: 8 });
    expect(column!.properties).not.toHaveProperty("backgroundColor");
  });
});

describe("pictures that run off the side", () => {
  it("are cut at the email's side and not at the box", async () => {
    const svg = `<rect x="0" y="110" width="200" height="60" fill="#e0482f"/><rect x="60" y="60" width="140" height="240" fill="${NAVY}"/>`;
    const prepared = await preparePicture(new Uint8Array(await drawPicture({ height: 360, svg }).png().toBuffer()));
    if (!prepared.isOk) throw new Error(prepared.message);
    const widths: number[] = [];
    await importPicture({ picture: prepared.picture, sessionId: "s", storeCut: async ({ bytes }) => (widths.push((await sharp(bytes).metadata()).width!), "https://cdn.test/a.png"), readBands: async () => ({ bands: [{ band: 1, background: YELLOW, items: [{ kind: "photo", box: [160, 30, 840, 340], column: 1, words: "", keptBecause: "", color: "", fill: "", size: 0, isBold: false, align: "left", radius: 0, font: "sans", webFont: "", description: "A hoodie" }] }] }) });
    expect(widths).toEqual([Math.round(0.34 * WIDTH)]);
  });
});

describe("matchType with narrow boxes", () => {
  it("finishes a word the box cut off", async () => {
    const pixels = await readPicture({ height: 100, svg: words({ text: "Harborlight", x: 40, y: 60, size: 30 }) });
    const title = item({ pixels, at: [40, 32, 105, 36], kind: "heading", words: "Harborlight", size: 27 });
    const [reading] = await matchType({ bands: [{ reading: { background: YELLOW, items: [title] }, pixels }], loadFace: async () => face });
    expect(Math.abs(reading!.items[0]!.size! - 30)).toBeLessThanOrEqual(1);
  });

  it("finds every line below a heavy letter's tail", async () => {
    const lines = ["Holds two cups and keeps", "them warm until noon."];
    const svg = `<rect x="150" y="20" width="34" height="38" fill="${NAVY}"/>${lines.map((text, index) => words({ text, x: 40, y: 82 + index * 26, size: 17 })).join("")}`;
    const pixels = await readPicture({ height: 150, svg });
    const copy = item({ pixels, at: [40, 66, 240, 50], words: lines.join(" "), size: 19 });
    const [reading] = await matchType({ bands: [{ reading: { background: YELLOW, items: [copy] }, pixels }], loadFace: async () => face });
    expect(reading!.items[0]!.size).toBe(17);
  });

  it("knows how wide a column can get before a word moves up", async () => {
    const lines = ["The fog rolls in before the first", "boat leaves, so we roast while the", "harbor is still asleep."];
    const pixels = await readPicture({ height: 160, svg: lines.map((text, index) => words({ text, x: 40, y: 50 + index * 28, size: 20 })).join("") });
    const copy = item({ pixels, at: [40, 32, 330, 84], words: lines.join(" "), size: 20 });
    const [reading] = await matchType({ bands: [{ reading: { background: YELLOW, items: [copy] }, pixels }], loadFace: async () => face });
    const { wrap } = reading!.items[0]!;
    const measure = (text: string) => face.measure({ text, size: 1, tracking: 0 });
    expect(wrap!.least).toBeCloseTo(Math.max(...lines.map(measure)), 5);
    expect(wrap!.most).toBeCloseTo(Math.min(measure(`${lines[0]} boat`), measure(`${lines[1]} harbor`)), 5);
  });
});
