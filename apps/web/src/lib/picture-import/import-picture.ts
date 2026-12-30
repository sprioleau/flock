import "server-only";
import { google } from "@ai-sdk/google";
import { generateObject } from "ai";
import sharp from "sharp";
import { reserveModelBudget } from "@/lib/model-budget";
import { createTraceId, hashIdentifier, logFailure, summarizeError } from "@/lib/observability/log";
import { modelTelemetryFor } from "@/lib/observability/model-telemetry";
import { cutSlice, sampleEdgeColor } from "@/lib/slice-rebuild/slice-image";
import { findPictureBands, type PictureBand } from "./bands";
import { buildPictureDocument, EMAIL_WIDTH_PX, listBandCuts, type BandCut, type BandInput } from "./build-document";
import { MAX_PICTURE_SIDE_RATIO, MIN_PICTURE_WIDTH } from "./limits";
import { normalizeReading, PICTURE_READING_PROMPT, pictureReadingModelSchema, type BandReading, type PictureBox, type PictureReadingModelOutput } from "./reading";
import type { PictureImportResult } from "./report";
import { tidyReading } from "./tidy";

/*
  A PNG or JPEG of an email, turned into a Flock email. The picture is split
  into bands by its own pixels, ONE vision call reads all of them, and the
  parts that can't be live text are cut out of the picture. When the reading
  fails the import still works: every band comes in as a picture and the
  report says so.
*/

export const PICTURE_READING_MODEL_ID = "gemini-3.5-flash-lite";
const MODEL_TIMEOUT_MS = 50_000;
/*
  Twice the email's width keeps cuts sharp on phones.
*/
const MAX_WIDTH_PX = EMAIL_WIDTH_PX * 2;
const READING_WIDTH_PX = 768;

export type ReadBands = (args: { bands: Uint8Array[]; sessionId: string }) => Promise<PictureReadingModelOutput>;
export type StoreCut = (args: { bytes: Uint8Array; contentType: string }) => Promise<string | null>;

async function readBandsWithGemini({ bands, sessionId }: { bands: Uint8Array[]; sessionId: string }): Promise<PictureReadingModelOutput> {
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
    abortSignal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
    maxRetries: 0,
    telemetry: modelTelemetryFor({ operation: "picture.import", traceId: createTraceId(), isMock: false, sessionHash: hashIdentifier(sessionId) }),
  });
  return object;
}

async function readAllBands({ bands, sessionId, readBands }: { bands: Uint8Array[]; sessionId: string; readBands: ReadBands | null }): Promise<(BandReading | null)[]> {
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
    return normalizeReading({ output: await readBands({ bands: small, sessionId }), bandCount: bands.length });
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
export async function growToBackground({ bytes, box, background, others, canTrim = false }: { bytes: Uint8Array; box: PictureBox; background: string | null; others: readonly PictureBox[]; canTrim?: boolean }): Promise<PictureBox> {
  if (background === null) {
    return box;
  }
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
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
  const isTaken = (side: keyof typeof edges, at: number) => {
    const [x, y] = [at / width, at / height];
    return others.some((other) =>
      side === "top" || side === "bottom"
        ? y > other.y && y < other.y + other.height && other.x < box.x + box.width && other.x + other.width > box.x
        : x > other.x && x < other.x + other.width && other.y < box.y + box.height && other.y + other.height > box.y,
    );
  };
  const reach = Math.round(MAX_CUT_GROWTH * width);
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
        if ((direction === 1 ? at > limit : at < limit) || isTaken(side, at)) return null;
        if (isLinePlain(side, at)) return at;
      }
      return null;
    };
    edges[side] = findEdge(isFlat) ?? findEdge(isNearlyFlat) ?? edges[side];
  }
  return { x: edges.left / width, y: edges.top / height, width: (edges.right + 1 - edges.left) / width, height: (edges.bottom + 1 - edges.top) / height };
}

const WHOLE_BOX = { x: 0, y: 0, width: 1, height: 1 };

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
  readBands = process.env.GOOGLE_GENERATIVE_AI_API_KEY ? readBandsWithGemini : null,
}: {
  picture: PreparedPicture;
  sessionId: string;
  storeCut: StoreCut;
  /*
    Null reads nothing: every band stays a picture.
  */
  readBands?: ReadBands | null;
}): Promise<PictureImportOutcome> {
  const { bands, scale } = picture;
  const toRead = bands.filter((band) => band.isEdge !== true);
  const [found, edgeColors] = await Promise.all([
    readAllBands({ bands: toRead.map((band) => band.bytes), sessionId, readBands }),
    Promise.all(bands.map((band) => sampleEdgeColor(band.bytes))),
  ]);
  const readings = await Promise.all(
    bands.map(async (band, index): Promise<BandReading | null> => {
      if (band.isEdge === true) {
        return EDGE_READING;
      }
      const reading = found[toRead.indexOf(band)] ?? null;
      if (reading === null) {
        return null;
      }
      const raw = await sharp(band.bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const tidied = tidyReading({ reading, pixels: { data: raw.data, width: raw.info.width, height: raw.info.height, channels: raw.info.channels }, background: edgeColors[index]! });
      const items = await Promise.all(
        tidied.items.map(async (item) =>
          item.kind === "photo" || item.kind === "art"
            ? {
                ...item,
                box: await growToBackground({
                  bytes: band.bytes,
                  box: item.box,
                  background: edgeColors[index]!,
                  /*
                    Art has gaps of its own, such as the lines of a logo.
                  */
                  canTrim: item.kind === "photo",
                  others: tidied.items.filter((other) => other !== item).map((other) => other.box),
                }),
              }
            : item,
        ),
      );
      return { ...reading, items };
    }),
  );
  const inputs: BandInput[] = bands.map((band, index) => ({
    height: band.height * scale,
    edgeColor: edgeColors[index]!,
    reading: readings[index]!,
    ...(band.dividerBelow === undefined ? {} : { dividerBelow: band.dividerBelow }),
  }));

  const cuts = listBandCuts(inputs);
  const sources = new Map<string, string>();
  const getKey = ({ bandIndex, item }: BandCut) => `${bandIndex}|${item === null ? "all" : JSON.stringify(item.box)}`;
  const stored = await Promise.all(
    cuts.map(async (cut) => {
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
  return { isOk: true, result: buildPictureDocument({ bands: inputs, getCutSrc: (cut) => sources.get(getKey(cut)) ?? "" }) };
}
