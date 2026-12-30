import "server-only";
import { findOutline } from "./find-outline";
import { google } from "@ai-sdk/google";
import { generateObject } from "ai";
import sharp from "sharp";
import { withTransientRetry } from "@/app/api/personas/transient-retry";
import { reserveModelBudget } from "@/lib/model-budget";
import { createTraceId, hashIdentifier, logFailure, summarizeError } from "@/lib/observability/log";
import { modelTelemetryFor } from "@/lib/observability/model-telemetry";
import { cutSlice, sampleEdgeColor } from "@/lib/slice-rebuild/slice-image";
import { findPictureBands, type PictureBand } from "./bands";
import { makeBackdrop } from "./backdrop";
import { buildPictureDocument, listBandCuts, type BandCut, type BandInput } from "./build-document";
import { findCards } from "./cards";
import { EMAIL_WIDTH_PX } from "./email-width";
import { getColorDistance, toRgb } from "./ink";
import { MAX_PICTURE_SIDE_RATIO, MIN_PICTURE_WIDTH } from "./limits";
import { normalizeReading, PICTURE_READING_PROMPT, pictureReadingModelSchema, placeInBand, type BandReading, type PictureBox, type PictureItem, type PictureReadingModelOutput } from "./reading";
import type { PictureImportResult } from "./report";
import { createFaceLoader, matchType } from "./match-type";
import { measureColors } from "./measure-colors";
import { findMeetingColor, fitShape, liftLogo } from "./measure-shapes";
import { storePanel, type StoreLayeredImage } from "./store-panel";
import { settleSign } from "./settle-boxes";
import { tidyReading, type BandPixels } from "./tidy";
import { gatherTiltedPanels } from "./tilted-panels";

/*
  A PNG or JPEG of an email, turned into a Flock email. The picture is split
  into bands by its own pixels, ONE vision call reads all of them, and the
  parts that can't be live text are cut out of the picture. When the reading
  fails the import still works: every band comes in as a picture and the
  report says so.
*/

export const PICTURE_READING_MODEL_ID = "gemini-3.5-flash-lite";
const MODEL_TIMEOUT_MS = 45_000;
/*
  A busy model often takes ten seconds to say so. The route has 90, so there
  is room to ask a third and fourth time.
*/
const READ_RETRY_DELAYS_MS = [1_200, 3_000, 5_000];
const READ_RETRY_DEADLINE_MS = 30_000;
/*
  A closer look at what the model skipped is a bonus: it only starts when
  there is time left, and has less of it.
*/
const CLOSER_LOOK_DEADLINE_MS = 45_000;
const CLOSER_LOOK_TIMEOUT_MS = 25_000;
const MIN_LOOK_WIDTH = 0.3;
const MIN_LOOK_HEIGHT = 0.2;
/*
  Twice the email's width keeps cuts sharp on phones.
*/
const MAX_WIDTH_PX = EMAIL_WIDTH_PX * 2;
const READING_WIDTH_PX = 768;

export type ReadBands = (args: { bands: Uint8Array[]; sessionId: string; timeoutMs?: number }) => Promise<PictureReadingModelOutput>;
export type StoreCut = (args: { bytes: Uint8Array; contentType: string }) => Promise<string | null>;

async function readBandsWithGemini({ bands, sessionId, timeoutMs = MODEL_TIMEOUT_MS }: { bands: Uint8Array[]; sessionId: string; timeoutMs?: number }): Promise<PictureReadingModelOutput> {
  const { object } = await generateObject({
    model: google(PICTURE_READING_MODEL_ID),
    schema: pictureReadingModelSchema,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: PICTURE_READING_PROMPT },
          ...bands.flatMap((bytes, index) => [
            { type: "text" as const, text: `Band ${index + 1}` },
            { type: "file" as const, mediaType: "image/jpeg", data: Buffer.from(bytes).toString("base64") },
          ]),
        ],
      },
    ],
    abortSignal: AbortSignal.timeout(timeoutMs),
    maxRetries: 0,
    telemetry: modelTelemetryFor({ operation: "picture.import", traceId: createTraceId(), isMock: false, sessionHash: hashIdentifier(sessionId) }),
  });
  return object;
}

async function readAllBands({ bands, sessionId, readBands, isCloserLook = false }: { bands: Uint8Array[]; sessionId: string; readBands: ReadBands | null; isCloserLook?: boolean }): Promise<(BandReading | null)[]> {
  const nothing = bands.map(() => null);
  if (readBands === null) {
    return nothing;
  }
  const budget = await reserveModelBudget({ priority: "chat" });
  if (!budget.isAllowed) {
    return nothing;
  }
  try {
    const small = await Promise.all(bands.map(async (bytes) => new Uint8Array(await sharp(bytes).resize({ width: READING_WIDTH_PX, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer())));
    /*
      A model that is busy for a moment is asked again: without a reading the
      whole email comes in as pictures.
    */
    const output = isCloserLook
      ? await readBands({ bands: small, sessionId, timeoutMs: CLOSER_LOOK_TIMEOUT_MS })
      : await withTransientRetry({ attempt: () => readBands({ bands: small, sessionId }), delaysMs: READ_RETRY_DELAYS_MS, deadlineMs: READ_RETRY_DEADLINE_MS });
    return normalizeReading({ output, bandCount: bands.length });
  } catch (error) {
    const summary = summarizeError(error);
    logFailure({ tag: "flock.pictureImport.readFailed", errorCode: summary.code, errorName: summary.name, statusCode: summary.statusCode, message: summary.message });
    return nothing;
  }
}

export type PictureImportOutcome = { isOk: true; result: PictureImportResult } | { isOk: false; message: string };

export interface PreparedPicture {
  bands: (PictureBand & { bytes: Uint8Array })[];
  scale: number;
}

/*
  Decode, upright, flatten and split. Refuses what isn't a picture of an
  email before anything is spent.
*/
export async function preparePicture(bytes: Uint8Array): Promise<{ isOk: true; picture: PreparedPicture } | { isOk: false; message: string }> {
  try {
    const metadata = await sharp(bytes).metadata();
    if (metadata.format !== "png" && metadata.format !== "jpeg") {
      return { isOk: false, message: "Choose a PNG or JPEG picture of an email." };
    }
    const upright = await sharp(bytes).rotate().flatten({ background: "#ffffff" }).resize({ width: MAX_WIDTH_PX, withoutEnlargement: true }).png({ compressionLevel: 3 }).toBuffer({ resolveWithObject: true });
    const { width, height } = upright.info;
    if (width < MIN_PICTURE_WIDTH) {
      return { isOk: false, message: `That picture is only ${width} px wide. Use one at least ${MIN_PICTURE_WIDTH} px wide so the words can be read.` };
    }
    if (height / width > MAX_PICTURE_SIDE_RATIO) {
      return { isOk: false, message: "That picture is too tall to import in one go. Split it into shorter pictures." };
    }
    const raw = await sharp(upright.data).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const found = findPictureBands({ data: raw.data, width, height, channels: raw.info.channels });
    const bands = await Promise.all(
      found.map(async (band) => ({
        ...band,
        bytes: new Uint8Array(await sharp(upright.data).extract({ left: 0, top: band.top, width, height: band.height }).png({ compressionLevel: 3 }).toBuffer()),
      })),
    );
    return { isOk: true, picture: { bands, scale: EMAIL_WIDTH_PX / width } };
  } catch {
    return { isOk: false, message: "That file isn't a picture Flock can read." };
  }
}

/*
  How far a cut may grow past the box it was given, as a share of the
  width: a loose box would otherwise clip a sign's corner or half a photo.
  A side that never reaches plain background is left where it was.
*/
const MAX_CUT_GROWTH = 0.25;
const MAX_PANEL_GROWTH = 0.6;
const MAX_CUT_TRIM = 0.03;
/*
  Channel distance that still counts as the band's own background.
*/
const BACKGROUND_NOISE = 22;
const FLAT_NOISE = 5;

function toChannels(hex: string): [number, number, number] {
  return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16)) as [number, number, number];
}

/*
  Push each side of a box out until it runs along plain background, or
  leave that side alone when it never does (a photo that fills the band).
*/
export async function growToBackground({ bytes, ...rest }: { bytes: Uint8Array; box: PictureBox; background: string | null; others: readonly PictureBox[]; canTrim?: boolean }): Promise<PictureBox> {
  return growBox({ ...rest, pixels: await readPixels(bytes) });
}

/*
  Compression turns white into almost white.
*/
const NEARLY_WHITE = 6;

function snapToWhite<Color extends string | null>(hex: Color): Color | "#ffffff" {
  return hex !== null && getColorDistance(toRgb(hex), [255, 255, 255]) <= NEARLY_WHITE ? "#ffffff" : hex;
}

async function readPixels(bytes: Uint8Array): Promise<BandPixels> {
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

function growBox({ pixels, box, background, others, canTrim = false, isPanel = false }: { pixels: BandPixels; box: PictureBox; background: string | null; others: readonly PictureBox[]; canTrim?: boolean; isPanel?: boolean }): PictureBox {
  if (background === null) {
    return box;
  }
  const { data, width, height, channels } = pixels;
  const color = toChannels(background);
  const createIsPlain = (noise: number) => (x: number, y: number) => {
    const offset = (y * width + x) * channels;
    return color.every((value, channel) => Math.abs(data[offset + channel]! - value) <= noise);
  };
  const edges = {
    left: Math.round(box.x * width),
    top: Math.round(box.y * height),
    right: Math.min(width, Math.round((box.x + box.width) * width)) - 1,
    bottom: Math.min(height, Math.round((box.y + box.height) * height)) - 1,
  };
  const start = { ...edges };
  const createIsLinePlain = (noise: number) => (side: keyof typeof edges, at: number) => {
    const isPlain = createIsPlain(noise);
    const isAcross = side === "top" || side === "bottom";
    const [from, to] = isAcross ? [start.left, start.right] : [start.top, start.bottom];
    for (let step = from; step <= to; step += 2) {
      if (!(isAcross ? isPlain(step, at) : isPlain(at, step))) return false;
    }
    return true;
  };
  const getPlainShare = (x: number) => {
    const isPlain = createIsPlain(BACKGROUND_NOISE);
    const rows = Array.from({ length: start.bottom - start.top + 1 }, (_, step) => start.top + step);
    return rows.filter((y) => isPlain(x, y)).length / rows.length;
  };
  const isTaken = (side: keyof typeof edges, at: number) => {
    const [x, y] = [at / width, at / height];
    return others.some((other) =>
      side === "top" || side === "bottom"
        ? y > other.y && y < other.y + other.height && other.x < box.x + box.width && other.x + other.width > box.x
        : x > other.x && x < other.x + other.width && other.y < box.y + box.height && other.y + other.height > box.y,
    );
  };
  /*
    White paper on cream is close to plain, so a panel only ends where the
    ground really is.
  */
  const reach = Math.round((isPanel ? MAX_PANEL_GROWTH : MAX_CUT_GROWTH) * width);
  const isFlat = createIsLinePlain(FLAT_NOISE);
  const isNearlyFlat = createIsLinePlain(BACKGROUND_NOISE);
  const trim = canTrim ? Math.round(MAX_CUT_TRIM * width) : 0;
  for (const side of ["left", "top", "right", "bottom"] as const) {
    const direction = side === "left" || side === "top" ? -1 : 1;
    /*
      Plain background just inside the box means a sliver of the next thing
      came along.
    */
    const inner = Array.from({ length: trim }, (_, step) => start[side] - (step + 1) * direction).find((at) => isFlat(side, at));
    if (inner !== undefined && !isFlat(side, start[side])) {
      edges[side] = inner;
      continue;
    }
    const limit = side === "right" ? width - 1 : side === "bottom" ? height - 1 : 0;
    /*
      A pale photo on a pale ground only ends where the ground is truly flat,
      so that is tried before a looser match.
    */
    const findEdge = (isLinePlain: typeof isFlat) => {
      for (let step = 0; step <= reach; step += 1) {
        const at = start[side] + step * direction;
        /*
          A picture on plain ground that is still drawn at the email's side
          runs off it.
        */
        if (direction === 1 ? at > limit : at < limit) return !isPanel && (side === "left" || side === "right") && step > 0 && getPlainShare(limit) > MIN_PLAIN_SIDE ? limit : null;
        /*
          A panel close to the words beside it keeps its corner: walk back
          from those words, past any ink above their box, to clear ground.
        */
        if (isTaken(side, at)) return isPanel ? (Array.from({ length: step }, (_, back) => at - (back + 1) * direction).find((line) => isNearlyFlat(side, line)) ?? null) : null;
        if (isLinePlain(side, at)) return at;
      }
      return null;
    };
    edges[side] = findEdge(isFlat) ?? (isPanel ? null : findEdge(isNearlyFlat)) ?? edges[side];
  }
  return { x: edges.left / width, y: edges.top / height, width: (edges.right + 1 - edges.left) / width, height: (edges.bottom + 1 - edges.top) / height };
}

const SAME_GROUND = 8;
const MIN_PLAIN_SIDE = 0.5;

const WHOLE_BOX = { x: 0, y: 0, width: 1, height: 1 };

const MAX_BLANK_SPREAD = 2;

async function getIsBlank(bytes: Uint8Array): Promise<boolean> {
  const { channels } = await sharp(bytes).stats();
  return channels.every(({ stdev }) => stdev <= MAX_BLANK_SPREAD);
}

/*
  A shaped edge with no words: a picture with nothing to say about it.
*/
const EDGE_READING: BandReading = {
  background: null,
  items: [{ kind: "art", box: WHOLE_BOX, column: 0, words: "", keptBecause: null, color: null, fill: null, size: null, isBold: false, align: "center", radius: 0, font: "sans", webFont: null, description: "" }],
};

export async function importPicture({
  picture,
  sessionId,
  storeCut,
  storeImage = null,
  readBands = process.env.GOOGLE_GENERATIVE_AI_API_KEY ? readBandsWithGemini : null,
}: {
  picture: PreparedPicture;
  sessionId: string;
  storeCut: StoreCut;
  /*
    Keeps a picture together with its layers. Without it, tilted panels come
    in as flat pictures.
  */
  storeImage?: StoreLayeredImage | null;
  /*
    Null reads nothing: every band stays a picture.
  */
  readBands?: ReadBands | null;
}): Promise<PictureImportOutcome> {
  const { bands, scale } = picture;
  const startedAtMs = Date.now();
  const toRead = bands.filter((band) => band.isEdge !== true);
  const [found, edgeColors] = await Promise.all([
    readAllBands({ bands: toRead.map((band) => band.bytes), sessionId, readBands }),
    Promise.all(bands.map(async (band) => snapToWhite(await sampleEdgeColor(band.bytes)))),
  ]);
  const getIsSameGround = (one: number, other: number) => {
    const [a, b] = [edgeColors[one] ?? null, edgeColors[other] ?? null];
    return a !== null && b !== null && getColorDistance(toRgb(a), toRgb(b)) <= SAME_GROUND;
  };
  const tidyBand = async ({ reading, index }: { reading: BandReading; index: number }) => {
    const pixels = await readPixels(bands[index]!.bytes);
    const background = edgeColors[index]!;
    const read = reading.items.map((item) => settleSign({ item, pixels, background }));
    const items = storeImage === null ? read : gatherTiltedPanels({ items: read, pixels, grow: ({ box, others }) => growBox({ pixels, box, background, others, isPanel: true }) });
    const tidied = tidyReading({ reading: { ...reading, items: items.map((item) => findOutline({ item: fitShape({ item, pixels }), pixels })) }, pixels, background, isOpen: { top: getIsSameGround(index, index - 1), bottom: getIsSameGround(index, index + 1) } });
    return {
      pixels,
      meetingColor: snapToWhite(findMeetingColor({ items: tidied.items, pixels })),
      reading: {
        ...reading,
        items: tidied.items.map((item) => {
          const others = tidied.items.filter((other) => other !== item).map((other) => other.box);
          /*
            Art has gaps of its own, such as the lines of a logo.
          */
          return (item.kind === "photo" || item.kind === "art") && item.panel === undefined ? { ...item, box: growBox({ pixels, box: item.box, background, others, canTrim: item.kind === "photo" }) } : item;
        }),
      },
    };
  };
  const firstReadings = bands.map((band) => (band.isEdge === true ? null : (found[toRead.indexOf(band)] ?? null)));
  const firstRead = await Promise.all(firstReadings.map((reading, index) => (reading === null ? null : tidyBand({ reading, index }))));
  /*
    The model at times leaves out a note, a picture or a whole band. Those are
    sent once more on their own, all in one call.
  */
  const isAnyRead = firstRead.some((band) => band !== null);
  const skipped = (
    await Promise.all(
      firstRead.map(async (band, index) => {
        if (band === null) {
          return isAnyRead && bands[index]!.isEdge !== true && !(await getIsBlank(bands[index]!.bytes)) ? [{ index, area: WHOLE_BOX }] : [];
        }
        return band.reading.items
          .filter((item) => item.isMissed === true && item.box.width >= MIN_LOOK_WIDTH && (item.box.height * band.pixels.height) / band.pixels.width >= MIN_LOOK_HEIGHT)
          .map((item) => ({ index, area: { x: 0, y: item.box.y, width: 1, height: item.box.height } }));
      }),
    )
  ).flat();
  const looks =
    skipped.length === 0 || Date.now() - startedAtMs > CLOSER_LOOK_DEADLINE_MS
      ? skipped.map(() => null)
      : await readAllBands({ bands: await Promise.all(skipped.map(async ({ index, area }) => (await cutSlice({ bytes: bands[index]!.bytes, box: area, format: "png" })).bytes)), sessionId, readBands, isCloserLook: true });
  const read = await Promise.all(
    firstRead.map(async (band, index) => {
      const own = skipped.map((one, at) => ({ ...one, look: looks[at] ?? null })).filter((one) => one.index === index);
      if (own.length === 0) {
        return band;
      }
      if (band === null) {
        const [whole] = own;
        return whole!.look === null ? null : tidyBand({ reading: whole!.look, index });
      }
      const first = firstReadings[index]!;
      const added = own.flatMap(({ area, look }) => (look === null ? [] : placeInBand({ items: look.items, area })));
      const next = added.length === 0 ? band : await tidyBand({ reading: { ...first, items: [...first.items, ...added] }, index });
      /*
        Still nobody knows what these show, so the report says so.
      */
      const unread = own.filter(({ look }) => look === null).map(({ area }) => area);
      const getIsUnread = (item: PictureItem) => item.isMissed === true && unread.some((area) => item.box.y < area.y + area.height && item.box.y + item.box.height > area.y);
      return { ...next, reading: { ...next.reading, items: next.reading.items.map((item) => (getIsUnread(item) ? { ...item, keptBecause: "unread" as const } : item)) } };
    }),
  );
  const readable = read.flatMap((band) => band ?? []);
  const loadFace = createFaceLoader();
  const colored = await matchType({ bands: measureColors(readable).map((reading, index) => ({ reading, pixels: readable[index]!.pixels })), loadFace });
  const readings = read.map((band, index): BandReading | null => (bands[index]!.isEdge === true ? EDGE_READING : band === null ? null : colored[read.filter((one) => one !== null).indexOf(band)]!));
  const backdrops = await Promise.all(
    readings.map(async (reading, index) => {
      const pixels = read[index]?.pixels;
      const made = reading === null || pixels === undefined ? null : makeBackdrop({ items: reading.items, pixels, background: read[index]?.meetingColor ?? edgeColors[index]! });
      return made === null ? null : storeCut({ bytes: new Uint8Array(await sharp(made.data, { raw: { width: made.width, height: made.height, channels: 3 } }).jpeg({ quality: 88 }).toBuffer()), contentType: "image/jpeg" });
    }),
  );
  /*
    A backdrop already shows whatever is drawn behind the words.
  */
  const withCards = readings.map((reading, index) => {
    const [pixels, page] = [read[index]?.pixels, read[index]?.meetingColor ?? edgeColors[index]!];
    if (reading === null || pixels === undefined || backdrops[index] !== null || page === null) {
      return { reading, cards: [] };
    }
    const { items, cards } = findCards({ items: reading.items, pixels, background: page });
    return { reading: { ...reading, items }, cards };
  });
  const inputs: BandInput[] = bands.map((band, index) => ({
    height: band.height * scale,
    edgeColor: read[index]?.meetingColor ?? edgeColors[index]!,
    reading: withCards[index]!.reading,
    backdropSrc: backdrops[index]!,
    cards: withCards[index]!.cards,
    ...(band.dividerBelow === undefined ? {} : { dividerBelow: band.dividerBelow }),
  }));

  const cuts = listBandCuts(inputs);
  const sources = new Map<string, string>();
  const getKey = ({ bandIndex, item }: BandCut) => `${bandIndex}|${item === null ? "all" : JSON.stringify(item.box)}`;
  const layered = new Set<string>();
  const stored = await Promise.all(
    cuts.map(async (cut) => {
      const pixels = read[cut.bandIndex]?.pixels;
      const layers = cut.item === null || pixels === undefined || storeImage === null ? null : await storePanel({ item: cut.item, pixels, sessionId, loadFace, storeCut, storeImage });
      if (layers !== null) {
        layered.add(getKey(cut));
        sources.set(getKey(cut), layers);
        return true;
      }
      const behind = read[cut.bandIndex]?.meetingColor ?? null;
      const logo = cut.item === null || pixels === undefined || behind === null ? null : liftLogo({ item: cut.item, pixels, behind });
      if (logo !== null) {
        const src = await storeCut({ bytes: new Uint8Array(await sharp(logo.data, { raw: { width: logo.width, height: logo.height, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer()), contentType: "image/png" });
        if (src !== null) {
          sources.set(getKey(cut), src);
        }
        return src !== null;
      }
      const piece = await cutSlice({ bytes: bands[cut.bandIndex]!.bytes, box: cut.item?.box ?? WHOLE_BOX, format: cut.item?.kind === "art" ? "png" : "jpeg" });
      const src = await storeCut({ bytes: piece.bytes, contentType: piece.contentType });
      if (src !== null) {
        sources.set(getKey(cut), src);
      }
      return src !== null;
    }),
  );
  if (stored.includes(false)) {
    return { isOk: false, message: "We couldn't save the pictures from your file. Try again in a moment." };
  }
  return { isOk: true, result: buildPictureDocument({ bands: inputs, getCutSrc: (cut) => sources.get(getKey(cut)) ?? "", getIsLayered: (cut) => layered.has(getKey(cut)) }) };
}
