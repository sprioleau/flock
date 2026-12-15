import { describe, expect, it } from "vitest";
import { guardDocumentImageCrops, renderToHTML, ROOT_BLOCK_ID, type EmailDocument, type ImageBlock, type ImageSafeZone } from "@flock/email-sdk";
import { countMaskClips, formatMaskClipReport, parseSafeZoneSidecar } from "./mask-clips";

/*
  The bench's mask-clip count, read back from HTML the SDK really renders,
  so the check and the renderer cannot drift apart.
*/

const POSTER = "https://cdn.test/poster.jpg";
const PORTRAIT = "https://cdn.test/portrait.jpg";

const SAFE_ZONES = new Map<string, ImageSafeZone>([
  [
    POSTER,
    {
      width: 1000,
      height: 1000,
      regions: {
        text: [
          { x: 0.03, y: 0.04, width: 0.3, height: 0.1 },
          { x: 0.65, y: 0.86, width: 0.3, height: 0.1 },
        ],
        faces: [],
        logo: [],
        subject: [],
      },
    },
  ],
  [
    PORTRAIT,
    {
      width: 1500,
      height: 1000,
      regions: { text: [], faces: [{ x: 0.72, y: 0.2, width: 0.16, height: 0.3 }], logo: [], subject: [] },
    },
  ],
]);

function documentWith(images: ImageBlock["properties"][]): EmailDocument {
  const ids = images.map((_, index) => `img_${String(index).padStart(4, "a")}`);
  return {
    [ROOT_BLOCK_ID]: { id: ROOT_BLOCK_ID, type: "root", parentId: null, childrenIds: ["sec_aaaa"], properties: { globals: {} } },
    sec_aaaa: { id: "sec_aaaa", type: "section", parentId: ROOT_BLOCK_ID, childrenIds: ids, properties: {} },
    ...Object.fromEntries(
      images.map((properties, index) => [
        ids[index],
        { id: ids[index], type: "image", parentId: "sec_aaaa", childrenIds: [], properties },
      ]),
    ),
  } as EmailDocument;
}

describe("countMaskClips", () => {
  it("counts a circle that cuts a poster's corner text and a centred circle that cuts a face", async () => {
    const html = await renderToHTML(
      documentWith([
        { src: POSTER, alt: "Poster", width: 200, shape: "circle" },
        { src: PORTRAIT, alt: "Guide", width: 200, shape: "circle" },
      ]),
    );
    const report = countMaskClips({ html, safeZones: SAFE_ZONES });
    expect(report.checkedCount).toBe(2);
    expect(report.clips).toEqual([
      { src: POSTER, region: "text" },
      { src: PORTRAIT, region: "faces" },
    ]);
  });

  it("counts nothing once the crop guard has run", async () => {
    const guarded = guardDocumentImageCrops({
      document: documentWith([
        { src: POSTER, alt: "Poster", width: 200, shape: "circle" },
        { src: PORTRAIT, alt: "Guide", width: 200, shape: "circle" },
      ]),
      safeZones: SAFE_ZONES,
    });
    const html = await renderToHTML(guarded);
    const report = countMaskClips({ html, safeZones: SAFE_ZONES });
    expect(report.clips).toEqual([]);
    expect(report.checkedCount).toBe(2);
  });

  it("skips images shown whole and images with no safe zone", async () => {
    const html = await renderToHTML(
      documentWith([
        { src: POSTER, alt: "Poster", width: 200 },
        { src: "https://cdn.test/unknown.jpg", alt: "Unknown", width: 200, shape: "circle" },
      ]),
    );
    expect(countMaskClips({ html, safeZones: SAFE_ZONES })).toEqual({ checkedCount: 0, clips: [] });
  });
});

describe("parseSafeZoneSidecar", () => {
  it("reads the stored analyses and fills missing region kinds", () => {
    const safeZones = parseSafeZoneSidecar(
      JSON.stringify({ images: { [POSTER]: { width: 10, height: 10, regions: { text: [{ x: 0, y: 0, width: 1, height: 0.1 }] } } } }),
    );
    expect(safeZones.get(POSTER)?.regions.faces).toEqual([]);
    expect(safeZones.get(POSTER)?.regions.text).toHaveLength(1);
  });
});

describe("formatMaskClipReport", () => {
  it("sums the batch", () => {
    expect(
      formatMaskClipReport([
        { name: "a", report: { checkedCount: 2, clips: [{ src: POSTER, region: "text" }] } },
        { name: "b", report: { checkedCount: 1, clips: [] } },
      ]),
    ).toContain("1 of 3 masked or cropped images");
  });
});
