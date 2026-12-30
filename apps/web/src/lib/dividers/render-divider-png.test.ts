import { DEFAULT_DIVIDER_SPEC } from "@flock/email-sdk";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { renderDividerPng } from "./render-divider-png";

async function readPixel(bytes: Uint8Array, { x, y }: { x: number; y: number }): Promise<number[]> {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * 4;
  return [...data.subarray(offset, offset + 4)];
}

describe("renderDividerPng", () => {
  it("leaves the side that cuts into a photo see-through and the other side solid", async () => {
    const spec = { ...DEFAULT_DIVIDER_SPEC, shape: "curve" as const, direction: "up" as const, depth: 40, bottomColor: "#b3135e" };
    const cut = await renderDividerPng({ ...spec, cutsInto: "above" });
    expect((await readPixel(cut, { x: 2, y: 2 }))[3]).toBe(0);
    expect(await readPixel(cut, { x: 600, y: 78 })).toEqual([0xb3, 0x13, 0x5e, 255]);
    const flat = await renderDividerPng(spec);
    expect((await readPixel(flat, { x: 2, y: 2 }))[3]).toBe(255);
  });
});
