import "server-only";
import sharp from "sharp";
import type { storeImageInConvex } from "@/app/api/generate-image/generation";
import { createLayeredPicture } from "@/lib/graphics/layers/create-layered-art";
import type { LoadFace } from "./match-type";
import type { PictureBox, PictureItem } from "./reading";
import type { BandPixels } from "./tidy";
import { buildPanelArt, eraseWords, planPanelLayers, toPixelRect } from "./tilted-panels";
import { clampRect, toHexColor } from "./ink";

/*
  Bakes a tilted panel's layers and keeps them beside the picture, so the
  layer editor can open it. Null when the panel can't be rebuilt closely:
  it then comes in as a plain cut-out, like before.
*/

export type StoreLayeredImage = typeof storeImageInConvex;

const COMPARE_WIDTH = 150;
/*
  Average channel distance from the original, over a small blurred copy. A
  similar font passes and a line in the wrong place doesn't.
*/
const MAX_AVERAGE_DIFFERENCE = 11;

async function measureDifference({ png, original }: { png: Buffer; original: Buffer }): Promise<number> {
  const [a, b] = await Promise.all(
    [png, original].map((bytes) => sharp(bytes).flatten({ background: "#ffffff" }).resize({ width: COMPARE_WIDTH, height: COMPARE_WIDTH, fit: "fill" }).blur(1.2).removeAlpha().raw().toBuffer()),
  );
  let sum = 0;
  for (let index = 0; index < a!.length; index += 1) sum += Math.abs(a![index]! - b![index]!);
  return sum / a!.length;
}

function cropPixels({ box, pixels }: { box: PictureBox; pixels: BandPixels }): Promise<Buffer> {
  const area = clampRect({ rect: toPixelRect({ box, pixels }), pixels });
  return sharp(pixels.data, { raw: { width: pixels.width, height: pixels.height, channels: pixels.channels as 3 } })
    .extract({ left: area.left, top: area.top, width: area.right - area.left, height: area.bottom - area.top })
    .png()
    .toBuffer();
}

export async function storePanel({
  item,
  pixels,
  sessionId,
  loadFace,
  storeCut,
  storeImage,
}: {
  item: PictureItem;
  pixels: BandPixels;
  sessionId: string;
  loadFace: LoadFace;
  storeCut: (args: { bytes: Uint8Array; contentType: string }) => Promise<string | null>;
  storeImage: StoreLayeredImage;
}): Promise<string | null> {
  if (item.panel === undefined) {
    return null;
  }
  const plan = await planPanelLayers({
    panel: item.panel,
    box: item.box,
    pixels,
    getFace: loadFace,
  });
  if (plan === null) {
    return null;
  }
  const erased = eraseWords({ plan, box: item.box, pixels });
  const original = await cropPixels({ box: item.box, pixels });
  const known = new Map<string, Uint8Array>();
  let paper: Parameters<typeof buildPanelArt>[0]["paper"];
  if (erased.isFlat === null) {
    const bytes = new Uint8Array(await sharp(erased.data, { raw: { width: erased.width, height: erased.height, channels: 3 } }).png({ compressionLevel: 9 }).toBuffer());
    const src = await storeCut({ bytes, contentType: "image/png" });
    if (src === null) {
      return null;
    }
    known.set(src, bytes);
    paper = { src, alt: item.description.slice(0, 300) };
  } else {
    paper = { color: toHexColor(erased.isFlat) };
  }
  const made = await createLayeredPicture({
    sessionId,
    art: buildPanelArt({ plan, box: item.box, pixels, paper }),
    knownImages: known,
    getIsAcceptable: async (png) => (await measureDifference({ png, original })) <= MAX_AVERAGE_DIFFERENCE,
    storeImage,
  });
  return made.isOk ? made.src : null;
}
