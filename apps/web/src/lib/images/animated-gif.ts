import { GIFEncoder, applyPalette, quantize } from "gifenc";
import sharp from "sharp";
import {
  DEFAULT_ANIMATION_FIT,
  MAX_ANIMATION_FRAMES,
  MAX_FRAME_MS,
  MIN_ANIMATION_FRAMES,
  MIN_FRAME_MS,
  type AnimationFit,
} from "./animation-limits";

/*
  Animated image sequences: two to six still images played in turn as one
  GIF, the free stop-gap until free video generation exists.

  Every frame is drawn at the first frame's size at email width, so the GIF
  never changes height: cropped to cover (centered) with fit "fill", or
  shown whole on white with fit "fit". Frames are flattened onto white (GIF has only on/off
  transparency, and a soft cutout edge would turn jagged), and given its own
  256-color palette so a frame with different colors keeps them.

  Email notes: Outlook on Windows shows only the first frame, so the first
  frame should work alone. GIFs over about 1 MB load slowly on phones.
*/

/*
  Twice a 600px email column would double the file for little gain in a
  GIF, so frames are made at the column width itself.
*/
export const ANIMATION_MAX_WIDTH = 600;

export interface EncodeAnimatedGifInput {
  frames: readonly Uint8Array[];
  frameMs: number;
  /*
    False plays the sequence once and stops on the last frame.
  */
  shouldLoop?: boolean;
  fit?: AnimationFit;
  maxWidth?: number;
}

export interface AnimatedGif {
  gif: Buffer;
  width: number;
  height: number;
  frameCount: number;
}

export async function encodeAnimatedGif({
  frames,
  frameMs,
  shouldLoop = true,
  fit = DEFAULT_ANIMATION_FIT,
  maxWidth = ANIMATION_MAX_WIDTH,
}: EncodeAnimatedGifInput): Promise<AnimatedGif> {
  if (frames.length < MIN_ANIMATION_FRAMES || frames.length > MAX_ANIMATION_FRAMES) {
    throw new Error(`An animation needs ${MIN_ANIMATION_FRAMES} to ${MAX_ANIMATION_FRAMES} frames.`);
  }
  const delay = Math.min(MAX_FRAME_MS, Math.max(MIN_FRAME_MS, Math.round(frameMs)));
  const first = await sharp(frames[0]).metadata();
  /*
    EXIF orientations 5 to 8 turn the picture a quarter turn, so a phone
    photo stored landscape shows portrait. Frames are drawn upright, so the
    size must be read upright too.
  */
  const isQuarterTurned = (first.orientation ?? 1) >= 5;
  const sourceWidth = (isQuarterTurned ? first.height : first.width) ?? maxWidth;
  const sourceHeight = (isQuarterTurned ? first.width : first.height) ?? maxWidth;
  const width = Math.min(maxWidth, sourceWidth);
  const height = Math.max(1, Math.round((width * sourceHeight) / sourceWidth));

  const encoder = GIFEncoder();
  for (const frame of frames) {
    const rgba = await sharp(frame)
      .rotate()
      .resize(width, height, {
        fit: fit === "fit" ? "contain" : "cover",
        position: "centre",
        background: "#ffffff",
      })
      .flatten({ background: "#ffffff" })
      .ensureAlpha()
      .raw()
      .toBuffer();
    const pixels = new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
    const palette = quantize(pixels, 256);
    encoder.writeFrame(applyPalette(pixels, palette), width, height, {
      palette,
      delay,
      repeat: shouldLoop ? 0 : -1,
    });
  }
  encoder.finish();
  return { gif: Buffer.from(encoder.bytes()), width, height, frameCount: frames.length };
}
