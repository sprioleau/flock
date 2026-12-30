import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { buildDividerSvg, DEFAULT_DIVIDER_SPEC, emailDocumentSchema, type DividerSpec } from "@flock/email-sdk";
import { buildPictureDocument, type BandInput } from "./build-document";
import { importPicture, preparePicture } from "./import-picture";
import { normalizeReading, type PictureItem, type PictureReadingModelOutput, toPlainWords } from "./reading";
import { getIsPartLive, setPartLive, summarizeParts, toImportWarnings } from "./report";

const WHITE = "#ffffff";
const GREEN = "#71b563";
const PINK = "#b3135e";

/*
  A 600 px wide picture of flat bands, with an optional drawn edge between.
*/
async function makePicture(parts: ({ color: string; height: number } | { spec: DividerSpec })[]): Promise<Uint8Array> {
  let top = 0;
  const layers: { input: Buffer; left: number; top: number }[] = [];
  for (const part of parts) {
    const input =
      "spec" in part
        ? await sharp(Buffer.from(buildDividerSvg(part.spec))).resize({ width: 600 }).png().toBuffer()
        : await sharp({ create: { width: 600, height: part.height, channels: 3, background: part.color } }).png().toBuffer();
    layers.push({ input, left: 0, top });
    top += (await sharp(input).metadata()).height ?? 0;
  }
  return new Uint8Array(await sharp({ create: { width: 600, height: top, channels: 3, background: WHITE } }).composite(layers).png().toBuffer());
}

type ModelItem = PictureReadingModelOutput["bands"][number]["items"][number];

function modelItem(item: Partial<ModelItem>): ModelItem {
  return {
    kind: "text", box: [200, 100, 400, 900], column: 0, words: "", keptBecause: "", color: "", fill: "", size: 0, isBold: false, align: "center", radius: 0, font: "sans", webFont: "", description: "",
    ...item,
  };
}

function readItems(items: Partial<ModelItem>[]): PictureItem[] {
  return normalizeReading({ output: { bands: [{ band: 1, background: GREEN, items: items.map(modelItem) }] }, bandCount: 1 })[0]?.items ?? [];
}

function build(items: Partial<ModelItem>[]) {
  const band: BandInput = { height: 400, edgeColor: GREEN, reading: { background: GREEN, items: readItems(items) } };
  return buildPictureDocument({ bands: [band], getCutSrc: () => "https://cdn.test/cut.png" });
}

const SIGN = { kind: "art", words: "30% OFF", keptBecause: "tilted", size: 80, fill: PINK, color: WHITE, radius: 16 };

describe("splitting a picture into bands", () => {
  it("cuts where the background changes", async () => {
    const prepared = await preparePicture(await makePicture([{ color: WHITE, height: 120 }, { color: GREEN, height: 300 }, { color: PINK, height: 200 }]));
    expect(prepared.isOk && prepared.picture.bands.map((band) => band.height)).toEqual([120, 300, 200]);
  });

  it("measures a curve between two colors as a divider", async () => {
    const spec: DividerSpec = { ...DEFAULT_DIVIDER_SPEC, shape: "curve", direction: "up", depth: 40, count: 1, roundness: 90, topColor: WHITE, bottomColor: PINK };
    const prepared = await preparePicture(await makePicture([{ color: WHITE, height: 200 }, { spec }, { color: PINK, height: 300 }]));
    const [first, second] = prepared.isOk ? prepared.picture.bands : [];
    expect(first?.dividerBelow).toMatchObject({ shape: "curve", direction: "up", topColor: WHITE, bottomColor: PINK });
    expect(Math.abs((first?.dividerBelow?.depth ?? 0) - 40)).toBeLessThanOrEqual(3);
    expect(second?.dividerBelow).toBeUndefined();
  });

  it("refuses what is not a readable picture of an email", async () => {
    expect((await preparePicture(new Uint8Array([1, 2, 3]))).isOk).toBe(false);
    const narrow = new Uint8Array(await sharp({ create: { width: 200, height: 400, channels: 3, background: WHITE } }).png().toBuffer());
    expect(await preparePicture(narrow)).toMatchObject({ isOk: false, message: expect.stringContaining("only 200 px wide") });
    const webp = new Uint8Array(await sharp({ create: { width: 600, height: 400, channels: 3, background: WHITE } }).webp().toBuffer());
    expect((await preparePicture(webp)).isOk).toBe(false);
  });
});

describe("normalizeReading", () => {
  it("drops malformed items and unknown values instead of guessing", () => {
    const items = readItems([
      { words: "Kept", webFont: "poppins", color: "#FFFFFF" },
      { words: "No box", box: [1, 2] },
      { words: "Odd kind", kind: "carousel" },
      { words: "", kind: "heading" },
      { words: "Made up font", webFont: "Definitely Not A Font", color: "red" },
    ]);
    expect(items.map((item) => [item.words, item.webFont, item.color])).toEqual([["Kept", "Poppins", WHITE], ["Made up font", null, null]]);
  });

  it("reports a band the model skipped as unread", () => {
    expect(normalizeReading({ output: { bands: [] }, bandCount: 2 })).toEqual([null, null]);
  });
});

describe("buildPictureDocument", () => {
  it("makes a valid email with live text, buttons and labels", () => {
    const { document, liveWords, parts } = build([
      { kind: "heading", box: [50, 100, 200, 900], words: "The perfect\ngift", size: 48, isBold: true, webFont: "Poppins" },
      { kind: "label", box: [250, 300, 300, 700], words: "New today", fill: WHITE, size: 14, radius: 99 },
      { kind: "button", box: [600, 300, 760, 700], words: "Shop now", fill: PINK, color: WHITE, size: 18, radius: 999, isBold: true },
    ]);
    expect(emailDocumentSchema.safeParse(document).success).toBe(true);
    expect(liveWords).toBe(7);
    expect(parts).toEqual([]);
    const button = Object.values(document).find((block) => block.type === "button");
    expect(button?.properties).toMatchObject({ label: "Shop now", backgroundColor: PINK, fontSize: 18, fontWeight: 700 });
    expect(document.root).toMatchObject({ properties: { webFonts: [{ family: "Poppins" }] } });
  });

  it("sets items that share a row in columns", () => {
    const { document } = build([
      { kind: "photo", box: [100, 0, 900, 480], column: 1, description: "Slippers" },
      { kind: "heading", box: [200, 520, 300, 900], column: 2, words: "Paws", align: "left" },
      { kind: "text", box: [400, 520, 500, 900], column: 2, words: "Twelve colors.", align: "left" },
    ]);
    const columns = Object.values(document).filter((block) => block.type === "column");
    expect(columns.map((column) => [column.childrenIds.length, (column.properties as { widthPercent?: number }).widthPercent])).toEqual([[1, 50], [2, 50]]);
    expect(emailDocumentSchema.safeParse(document).success).toBe(true);
  });

  it("explains each part that stayed a picture and swaps it both ways", () => {
    const result = build([SIGN, { kind: "text", box: [600, 100, 700, 900], words: "Everything ships free." }]);
    const [part] = result.parts;
    expect(part).toMatchObject({ title: "“30% OFF”", reason: "tilted" });
    expect(summarizeParts({ result, doc: result.document })).toEqual({ liveWords: 3, allWords: 5, pictureCount: 1, layeredCount: 0 });
    expect(toImportWarnings({ result, doc: result.document })).toHaveLength(1);

    const live = setPartLive({ doc: result.document, part: part!, isLive: true });
    expect(getIsPartLive({ doc: live, part: part! })).toBe(true);
    expect(emailDocumentSchema.safeParse(live).success).toBe(true);
    expect(summarizeParts({ result, doc: live })).toEqual({ liveWords: 5, allWords: 5, pictureCount: 0, layeredCount: 0 });
    expect(toImportWarnings({ result, doc: live })).toEqual([]);
    expect(setPartLive({ doc: live, part: part!, isLive: false })).toEqual(result.document);
  });

  it("counts words in layers as editable", () => {
    const band: BandInput = { height: 400, edgeColor: GREEN, reading: { background: GREEN, items: readItems([SIGN]) } };
    const result = buildPictureDocument({ bands: [band], getCutSrc: () => "https://cdn.test/cut.png", getIsLayered: () => true });
    expect(summarizeParts({ result, doc: result.document })).toEqual({ liveWords: 2, allWords: 2, pictureCount: 0, layeredCount: 1 });
    expect(toImportWarnings({ result, doc: result.document })).toMatchObject([{ code: "picture-layers", detail: expect.stringContaining("Edit layers") }]);
  });
});

describe("a headline with a fill", () => {
  it("is a label, so its shape stays", () => {
    expect(readItems([{ kind: "heading", words: "2 FOR 1", fill: "#a0208f", color: WHITE, box: [100, 100, 200, 300] }])[0]).toMatchObject({ kind: "label", fill: "#a0208f" });
  });

  it("has no shape when the fill is the color of the section", () => {
    expect(readItems([{ kind: "heading", words: "2 FOR 1", fill: GREEN, color: WHITE, box: [100, 100, 200, 300] }])[0]).toMatchObject({ kind: "heading", fill: null });
  });

  it("is a band of color when it runs across the email", () => {
    expect(readItems([{ kind: "heading", words: "2 FOR 1", fill: "#a0208f", color: WHITE, box: [100, 0, 200, 1000] }])[0]).toMatchObject({ kind: "heading", fill: "#a0208f" });
  });
});

describe("toPlainWords", () => {
  it("turns HTML the model wrote into plain words", () => {
    expect(toPlainWords("The boats<br>are back<br />early.")).toBe("The boats\nare back\nearly.");
    expect(toPlainWords("ABOUT &nbsp; VISIT")).toBe("ABOUT   VISIT");
    expect(toPlainWords("OPEN DAILY  •  DOCK SIDE")).toBe("OPEN DAILY • DOCK SIDE");
    expect(toPlainWords("Salt &amp; <strong>pepper</strong>")).toBe("Salt & **pepper**");
  });

  it("leaves ordinary symbols alone", () => {
    expect(toPlainWords("Under 3 < 5 & AT&T <3")).toBe("Under 3 < 5 & AT&T <3");
  });
});

describe("importPicture", () => {
  async function run(readBands: Parameters<typeof importPicture>[0]["readBands"]) {
    const prepared = await preparePicture(await makePicture([{ color: WHITE, height: 150 }, { color: GREEN, height: 250 }]));
    if (!prepared.isOk) throw new Error(prepared.message);
    let count = 0;
    return importPicture({ picture: prepared.picture, sessionId: "s", readBands, storeCut: async () => `https://cdn.test/${(count += 1)}.png` });
  }

  it("still imports every band as a picture when nothing could be read", async () => {
    for (const readBands of [null, async () => Promise.reject(new Error("down"))]) {
      const outcome = await run(readBands);
      expect(outcome).toMatchObject({ isOk: true, result: { isRead: false, liveWords: 0, parts: [{ reason: "unread" }, { reason: "unread" }] } });
    }
  });

  it("asks again when the model is busy for a moment", async () => {
    let calls = 0;
    const outcome = await run(async () => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error("This model is currently experiencing high demand."), { statusCode: 503 });
      return { bands: [{ band: 1, background: WHITE, items: [modelItem({ kind: "text", words: "Hello there", box: [300, 200, 600, 800] })] }] };
    });
    expect(calls).toBe(2);
    expect(outcome).toMatchObject({ isOk: true, result: { isRead: true, liveWords: 2 } });
  });

  it("asks once when the quota is used up", async () => {
    let calls = 0;
    await run(async () => {
      calls += 1;
      throw Object.assign(new Error("Quota exceeded"), { statusCode: 429 });
    });
    expect(calls).toBe(1);
  });

  it("says so when the cut-outs can't be saved", async () => {
    const prepared = await preparePicture(await makePicture([{ color: WHITE, height: 150 }]));
    if (!prepared.isOk) throw new Error(prepared.message);
    expect(await importPicture({ picture: prepared.picture, sessionId: "s", readBands: null, storeCut: async () => null })).toMatchObject({ isOk: false });
  });

  it("grows a loose cut to the edge of the art", async () => {
    const sizes: number[] = [];
    const sign = await sharp({ create: { width: 300, height: 100, channels: 3, background: PINK } }).png().toBuffer();
    const picture = await sharp({ create: { width: 600, height: 300, channels: 3, background: GREEN } }).composite([{ input: sign, left: 150, top: 100 }]).png().toBuffer();
    const prepared = await preparePicture(new Uint8Array(picture));
    if (!prepared.isOk) throw new Error(prepared.message);
    await importPicture({
      picture: prepared.picture,
      sessionId: "s",
      readBands: async () => ({ bands: [{ band: 1, background: GREEN, items: [modelItem({ ...SIGN, box: [370, 270, 630, 730] })] }] }),
      storeCut: async ({ bytes }) => {
        const { width, height } = await sharp(bytes).metadata();
        sizes.push(width, height);
        return "https://cdn.test/sign.png";
      },
    });
    expect(sizes[0]).toBeGreaterThanOrEqual(300);
    expect(sizes[1]).toBeGreaterThanOrEqual(100);
  });
});
