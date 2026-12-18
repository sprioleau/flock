import { describe, expect, it } from "vitest";
import { getSectionTemplate, type Block, type ImageBlock, type ImageSafeZone, type Operation } from "@flock/email-sdk";
import { buildAgentImagePool, fillOperationImages, type AgentImagePool } from "./agent-image-fill";

/*
  The agent's image choice with safe zones known (lib/image-regions): no
  overlay type on a picture that already has words, faces from the analysis
  move the type, color blobs are not photos, and a round slot neither takes
  nor cuts a photo whose text the circle would cut.
*/

const POSTER = "https://cdn.example.com/sale-poster.jpg";
const BEACH = "https://cdn.example.com/beach.jpg";
const FACE_RIGHT = "https://cdn.example.com/guide-right.jpg";
const BLOB = "https://cdn.example.com/blob.jpg";
const CORNER_TEXT = "https://cdn.example.com/menu-board.jpg";
const PORTRAIT = "https://cdn.example.com/portrait.jpg";

function zone(regions: Partial<ImageSafeZone["regions"]>, extra: Partial<ImageSafeZone> = {}): ImageSafeZone {
  return { width: 1600, height: 1000, regions: { text: [], faces: [], logo: [], subject: [], ...regions }, ...extra };
}

const SAFE_ZONES = new Map<string, ImageSafeZone>([
  [POSTER, zone({ text: [{ x: 0.1, y: 0.3, width: 0.8, height: 0.25 }] })],
  [BEACH, zone({ subject: [{ x: 0, y: 0.8, width: 1, height: 0.2 }] })],
  [FACE_RIGHT, zone({ faces: [{ x: 0.66, y: 0.2, width: 0.14, height: 0.3 }] })],
  [BLOB, zone({}, { isPhoto: false })],
  [
    CORNER_TEXT,
    zone(
      {
        text: [
          { x: 0.03, y: 0.04, width: 0.3, height: 0.1 },
          { x: 0.65, y: 0.86, width: 0.3, height: 0.1 },
        ],
      },
      { width: 1000, height: 1000 },
    ),
  ],
  [PORTRAIT, zone({ faces: [{ x: 0.4, y: 0.25, width: 0.2, height: 0.3 }] }, { width: 1000, height: 1000 })],
]);

function sectionOp(templateId: string, params: Record<string, unknown>): Extract<Operation, { name: "addSection" }> {
  const template = getSectionTemplate(templateId);
  if (template === undefined) throw new Error(`no template ${templateId}`);
  const built = template.build({ params: template.paramsSchema.parse(params) });
  return { name: "addSection", section: built.section, children: built.children, index: 0 };
}

function fill(op: Operation, pool: AgentImagePool): { section: Block; children: readonly Block[] } {
  const [filled] = fillOperationImages({ ops: [op], pool }).ops;
  if (filled?.name !== "addSection") throw new Error("expected an addSection op");
  return { section: filled.section, children: filled.children ?? [] };
}

function overlay(pool: AgentImagePool) {
  return fill(sectionOp("hero-overlay", { headline: "Out on the water", ctaLabel: "Shop", ctaHref: "https://example.com" }), pool);
}

function quote(pool: AgentImagePool): ImageBlock {
  const { children } = fill(sectionOp("quote-portrait", { quote: "Best bag I own.", attribution: "Sam" }), pool);
  const image = children.find((block): block is ImageBlock => block.type === "image");
  if (image === undefined) throw new Error("no image");
  return image;
}

describe("overlay heroes with safe zones", () => {
  it("keeps overlay type off a picture that already has words, even when it comes first", () => {
    const { section } = overlay({ photos: [POSTER, BEACH], logo: null, safeZones: SAFE_ZONES });
    expect((section.properties as { backgroundImageUrl?: string }).backgroundImageUrl).toBe(BEACH);
  });

  it("sets the type against a face the analysis found to one side", () => {
    const { section } = overlay({ photos: [FACE_RIGHT], logo: null, safeZones: SAFE_ZONES });
    expect((section.properties as { backgroundPosition?: string }).backgroundPosition).toBe("center right");
  });
});

describe("the pool with safe zones", () => {
  it("drops images that are not photos when real photos exist, and keeps them when nothing else does", () => {
    const sources = { libraryImages: [], brandLogoUrl: null };
    const pool = buildAgentImagePool({
      draftDoc: {},
      sources: { ...sources, brandImageUrls: [BLOB, BEACH], imageSafeZones: SAFE_ZONES },
    });
    expect(pool.photos).toEqual([BEACH]);
    const onlyBlob = buildAgentImagePool({
      draftDoc: {},
      sources: { ...sources, brandImageUrls: [BLOB], imageSafeZones: SAFE_ZONES },
    });
    expect(onlyBlob.photos).toEqual([BLOB]);
  });

  it("feeds analysed faces to overlay placement and analysed sizes to the aspects", () => {
    const pool = buildAgentImagePool({
      draftDoc: {},
      sources: { libraryImages: [], brandLogoUrl: null, brandImageUrls: [FACE_RIGHT], imageSafeZones: SAFE_ZONES },
    });
    expect(pool.aspects?.get(FACE_RIGHT)).toBeCloseTo(1.6);
    expect(pool.safeZones?.get(FACE_RIGHT)?.regions.faces).toHaveLength(1);
  });
});

describe("round slots with safe zones", () => {
  it("prefers a photo the circle keeps whole", () => {
    expect(quote({ photos: [CORNER_TEXT, PORTRAIT], logo: null, safeZones: SAFE_ZONES }).properties.src).toBe(PORTRAIT);
  });

  it("turns the circle into a rounded rectangle when the only photo has text the circle would cut", () => {
    const image = quote({ photos: [CORNER_TEXT], logo: null, safeZones: SAFE_ZONES });
    expect(image.properties.src).toBe(CORNER_TEXT);
    expect(image.properties.shape).toBeUndefined();
    expect(image.properties.borderRadius).toBeGreaterThan(0);
  });
});
