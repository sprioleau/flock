import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { buildPictureDocument } from "./build-document";
import { findCards } from "./cards";
import type { PictureItem } from "./reading";
import { tidyReading, type BandPixels } from "./tidy";

const PAGE = "#faf6ee";
const CARD = "#fffdf8";
const NAVY = "#17324d";
const [WIDTH, HEIGHT] = [600, 400];

async function draw(svg: string): Promise<BandPixels> {
  const { data, info } = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}"><rect width="100%" height="100%" fill="${PAGE}"/>${svg}</svg>`)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

function item({ at: [x, y, width, height], ...rest }: { at: [number, number, number, number] } & Partial<PictureItem>): PictureItem {
  return { kind: "text", box: { x: x / WIDTH, y: y / HEIGHT, width: width / WIDTH, height: height / HEIGHT }, column: 0, words: "Some words", keptBecause: null, color: NAVY, fill: null, size: 14, isBold: false, align: "left", radius: 0, font: "sans", webFont: null, description: "", ...rest };
}

/*
  Marks as thin as the strokes of real letters.
*/
const ink = ([x, y, width, height]: [number, number, number, number]) => `<path d="M${x} ${y + height / 2}h${width}" stroke="${NAVY}" stroke-width="${height}" stroke-dasharray="2 5"/>`;
const [LEFT, RIGHT] = [30, 309];
const products = [LEFT, RIGHT].flatMap((x, column) => [
  item({ at: [x, 40, 261, 160], kind: "photo", words: "", description: "A mug", column }),
  item({ at: [x + 20, 220, 120, 18], kind: "heading", size: 18, words: "Night Ferry", column }),
  item({ at: [x + 20, 250, 60, 14], words: "$18.00", column }),
]);
const contents = [LEFT, RIGHT].map((x) => `<rect x="${x}" y="40" width="261" height="160" fill="#cfe6ef"/>${ink([x + 24, 224, 100, 10])}${ink([x + 24, 253, 40, 8])}`).join("");
const frames = (more: string) => [LEFT, RIGHT].map((x) => `<rect x="${x}" y="40" width="261" height="250" rx="12" ${more}/>`).join("");
const SOFT = `<filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="3" stdDeviation="5" flood-color="#000" flood-opacity=".16"/></filter>`;

const find = async (svg: string, items: readonly PictureItem[] = products) => findCards({ items, pixels: await draw(svg), background: PAGE });

describe("finding cards", () => {
  it("finds two cards with a soft shadow under their photos", async () => {
    const { cards } = await find(`${SOFT}${frames(`fill="${CARD}" filter="url(#s)"`)}${contents}`);
    expect(cards).toHaveLength(2);
    for (const [index, { box, border, shadow, radius }] of cards.entries()) {
      expect(Math.abs(box.x * WIDTH - [LEFT, RIGHT][index]!)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.width * WIDTH - 261)).toBeLessThanOrEqual(2);
      expect(Math.abs((box.y + box.height) * HEIGHT - 290)).toBeLessThanOrEqual(1);
      expect(border).toBeNull();
      expect(shadow!.y).toBeGreaterThan(0);
      expect(shadow!.blur).toBeGreaterThan(3);
      expect(Math.abs(radius - 12)).toBeLessThanOrEqual(3);
    }
  });

  it("walks past a letter that pokes out of its box", async () => {
    const { cards } = await find(`${SOFT}${frames(`fill="${CARD}" filter="url(#s)"`)}${contents}${[LEFT, RIGHT].map((x) => ink([x + 140, 226, 3, 8])).join("")}`);
    expect(cards.map(({ box }) => Math.round(box.width * WIDTH))).toEqual([261, 261]);
  });

  it("reads an outline and its thickness", async () => {
    const outlined = [item({ at: [200, 120, 200, 24], kind: "heading", align: "center" })];
    const { cards } = await find(`<rect x="31" y="81" width="538" height="198" rx="16" fill="none" stroke="${NAVY}" stroke-width="2"/>${ink([210, 126, 180, 12])}`, outlined);
    expect(cards).toMatchObject([{ border: { size: 2, color: NAVY }, shadow: null }]);
    expect(Math.abs(cards[0]!.radius - 17)).toBeLessThanOrEqual(3);
  });

  it("finds a card that only differs in color", async () => {
    const { cards } = await find(`${frames('fill="#e3eef2"')}${contents}`);
    expect(cards).toMatchObject([{ fill: "#e3eef2", border: null, shadow: null }, { fill: "#e3eef2" }]);
  });

  it("finds nothing in a product grid without cards", async () => {
    expect((await find(contents)).cards).toEqual([]);
  });

  it("finds nothing on a full-width strip", async () => {
    const strip = [item({ at: [200, 120, 200, 24] })];
    expect((await find(`<rect y="80" width="600" height="120" fill="${CARD}"/>${ink([210, 126, 180, 12])}`, strip)).cards).toEqual([]);
  });
});

describe("building cards", () => {
  it("draws each card as a column with the same frame", async () => {
    const pixels = await draw(`${SOFT}${frames(`fill="${CARD}" filter="url(#s)"`)}${contents}`);
    const { items, cards } = findCards({ items: products, pixels, background: PAGE });
    const { document } = buildPictureDocument({ bands: [{ height: HEIGHT, edgeColor: PAGE, reading: { background: PAGE, items }, cards }], getCutSrc: () => "https://cdn.test/cut.png" });
    const columns = Object.values(document).flatMap((block) => (block.type === "column" && block.properties.shadow !== undefined ? [block] : []));
    expect(columns).toHaveLength(2);
    expect(columns[0]!.properties.shadow).toEqual(columns[1]!.properties.shadow);
    expect(columns[0]!.properties.borderRadius).toBe(columns[1]!.properties.borderRadius);
  });
});

describe("a line on the edge of a band", () => {
  const words = [item({ at: [200, 120, 200, 24] })];
  const count = (pixels: BandPixels, isOpen: { top: boolean; bottom: boolean }) => tidyReading({ reading: { background: PAGE, items: words }, pixels, background: PAGE, isOpen }).items.filter(({ kind }) => kind === "rule").length;
  it("is a divider only when the section above has the same color", async () => {
    const pixels = await draw(`<rect y="0" width="600" height="1" fill="#c9c5bd"/>${ink([210, 126, 180, 12])}`);
    expect(count(pixels, { top: true, bottom: false })).toBe(1);
    expect(count(pixels, { top: false, bottom: false })).toBe(0);
  });
});
