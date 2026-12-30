import sharp from "sharp";
import { describe, expect, it } from "vitest";
import type { PictureItem } from "./reading";
import { tidyReading } from "./tidy";

const GREEN = "#71b563";
const PINK = "#b3135e";

function item({ at: [x, y, width, height], ...rest }: { at: [number, number, number, number] } & Partial<PictureItem>): PictureItem {
  return { kind: "photo", box: { x: x / 600, y: y / 400, width: width / 600, height: height / 400 }, column: 0, words: "", keptBecause: null, color: null, fill: null, size: null, isBold: false, align: "center", radius: 0, font: "sans", webFont: null, description: "", ...rest };
}

/*
  A 600 by 400 green band with some SVG on it.
*/
async function tidy({ svg = "", items }: { svg?: string; items: PictureItem[] }): Promise<PictureItem[]> {
  const drawing = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="${GREEN}"/>${svg}</svg>`);
  const { data, info } = await sharp(drawing).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return tidyReading({ reading: { background: GREEN, items }, pixels: { data, width: info.width, height: info.height, channels: info.channels }, background: GREEN }).items;
}

describe("tidyReading", () => {
  it("does not set words again that are already on a photo", async () => {
    const items = await tidy({ items: [item({ at: [0, 0, 600, 300], description: "Beans" }), item({ kind: "label", at: [150, 240, 300, 30], words: "Limited time", fill: "#000000" }), item({ kind: "text", at: [100, 340, 400, 30], words: "Below" })] });
    expect(items.map(({ kind, words, keptBecause }) => [kind, words, keptBecause])).toEqual([["photo", "Limited time", "on-photo"], ["text", "Below", null]]);
  });

  it("cuts overlapping pictures and their neighbors as one scene", async () => {
    const items = await tidy({ items: [item({ at: [30, 20, 150, 250] }), item({ at: [140, 200, 150, 80] }), item({ at: [450, 20, 100, 250] })] });
    expect(items).toHaveLength(1);
    expect(items[0]?.box).toMatchObject({ x: 0, width: 1 });
  });

  it("keeps pictures that stand apart", async () => {
    expect(await tidy({ items: [item({ at: [30, 20, 250, 250] }), item({ at: [320, 20, 250, 250] })] })).toHaveLength(2);
  });

  it("spots a tilted sign that was read as a level label", async () => {
    const sign = { kind: "label" as const, at: [150, 100, 300, 100] as [number, number, number, number], words: "30% OFF", fill: PINK };
    const draw = (degrees: number) => `<rect x="150" y="100" width="300" height="100" fill="${PINK}" transform="rotate(${degrees} 300 150)"/>`;
    expect((await tidy({ svg: draw(-4), items: [item(sign)] }))[0]).toMatchObject({ kind: "art", keptBecause: "tilted" });
    expect((await tidy({ svg: draw(0), items: [item(sign)] }))[0]).toMatchObject({ kind: "label", keptBecause: null });
  });

  it("takes in the rest of a headline whose box ends halfway through it", async () => {
    const letters = [0, 1, 2, 3, 4].map((at) => `<rect x="${60 + at * 40}" y="50" width="16" height="50" fill="${PINK}"/>`).join("");
    const headline = (color: string) => tidy({ svg: letters, items: [item({ kind: "heading", at: [50, 45, 220, 30], words: "Hello", color, size: 48 })] });
    const [found] = await headline(PINK);
    expect(Math.abs((found!.box.y + found!.box.height) * 400 - 100)).toBeLessThan(3);
    const [other] = await headline("#111111");
    expect(Math.round((other!.box.y + other!.box.height) * 400)).toBe(75);
  });

  it("finds a picture nobody listed, but not lines of words", async () => {
    const words = item({ kind: "heading", at: [100, 300, 400, 40], words: "Below" });
    const found = await tidy({ svg: `<circle cx="300" cy="150" r="80" fill="${PINK}"/>`, items: [words] });
    expect(found.map(({ kind }) => kind)).toEqual(["photo", "heading"]);
    const lines = [40, 80, 120, 160, 200].map((y) => `<rect x="100" y="${y}" width="400" height="20" fill="${PINK}"/>`).join("");
    expect(await tidy({ svg: lines, items: [words] })).toHaveLength(1);
  });

  it("finds a thin line across the email, but not where two colors meet", async () => {
    const words = item({ kind: "text", at: [100, 40, 400, 40], words: "Above" });
    const [, line] = await tidy({ svg: `<rect x="40" y="200" width="520" height="2" fill="#ffffff"/>`, items: [words] });
    expect(line).toMatchObject({ kind: "rule", color: "#ffffff" });
    expect(await tidy({ svg: `<rect x="0" y="396" width="600" height="4" fill="#ffffff"/>`, items: [words] })).toHaveLength(1);
  });

  it("reads words on a band of their own color as a strip", async () => {
    const [strip] = await tidy({ svg: `<rect y="150" width="600" height="50" fill="${PINK}"/>`, items: [item({ kind: "text", at: [10, 165, 580, 20], words: "Free shipping this week", size: 14 })] });
    expect(strip).toMatchObject({ isStrip: true });
    expect([strip!.box.y * 400, strip!.box.height * 400].map(Math.round)).toEqual([150, 50]);
  });

  it("joins copy that was read in two halves", async () => {
    const items = await tidy({ items: [item({ kind: "text", at: [40, 40, 500, 30], words: "We roast through the week", size: 18 }), item({ kind: "text", at: [40, 72, 500, 30], words: "to fill the orders.", size: 18 })] });
    expect(items.map(({ words }) => words)).toEqual(["We roast through the week to fill the orders."]);
  });

  it("keeps a torn edge in the photo above it", async () => {
    const teeth = Array.from({ length: 20 }, (_, index) => `L${index * 30 + 15} 399 L${index * 30 + 30} 385`).join(" ");
    const [photo] = await tidy({ svg: `<path d="M0 0 L0 385 ${teeth} L600 0 Z" fill="${PINK}"/>`, items: [item({ at: [0, 0, 600, 386] })] });
    expect(photo!.box.height).toBe(1);
  });
});
