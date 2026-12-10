import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { GET } from "./route";

function callRoute(file: string): Promise<Response> {
  return GET(new Request(`https://flockto.email/d/v1/${file}`), { params: Promise.resolve({ file }) } as never);
}

async function readPixel(bytes: Buffer, { x, y }: { x: number; y: number }): Promise<string> {
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return `#${[data[offset]!, data[offset + 1]!, data[offset + 2]!].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

describe("GET /d/v1/<spec>.png", () => {
  it("draws the slant at 2x, top color above the edge and bottom color below, cached for a year", async () => {
    const response = await callRoute("slant-down-40-6-c8102e-ffffff.png");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toContain("immutable");

    const bytes = Buffer.from(await response.arrayBuffer());
    const metadata = await sharp(bytes).metadata();
    expect([metadata.width, metadata.height]).toEqual([1200, 80]);
    /*
      A down slant: the right end is all top color, the left end all bottom color.
    */
    expect(await readPixel(bytes, { x: 1195, y: 70 })).toBe("#c8102e");
    expect(await readPixel(bytes, { x: 5, y: 70 })).toBe("#ffffff");
  });

  it("answers anything but a canonical divider name with an uncached 404", async () => {
    for (const file of ["slant-down-40-6-C8102E-ffffff.png", "slant-down-400-6-c8102e-ffffff.png", "../../etc.png"]) {
      const response = await callRoute(file);
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });
});
