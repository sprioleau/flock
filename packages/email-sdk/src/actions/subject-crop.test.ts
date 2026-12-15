import { describe, expect, it } from "vitest";
import type { Operation } from "../operations/ops";
import type { Block, ImageBlock } from "../schema/blocks";
import type { ImageSafeZone } from "../render/safe-zone";
import { buildComposedDrafts, resolveCreateDraftCommand, type DraftSectionPlan } from "./compose-draft";
import { settleImageMasks } from "./image-masks";
import { cropPlainBackdropsToSubject } from "./subject-crop";
import { createEmptyDocument } from "../store/document";

/*
  Batch 04: Allbirds' square product shots, a shoe across the middle of a
  white studio backdrop, showed as a square hero and tall tiles that were
  two thirds empty white.
*/

function createSeededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

const SITE = "https://shop.example.com";
const header: DraftSectionPlan = { templateId: "header", params: { brandName: "Juniper", navLinks: [] } };
const footer: DraftSectionPlan = { templateId: "footer", params: { companyName: "Juniper" } };
const hero: DraftSectionPlan = {
  templateId: "hero",
  params: { headline: "Gifts they will wear", body: "Made with natural materials.", ctaLabel: "Shop", ctaHref: SITE },
};
const trio: DraftSectionPlan = {
  templateId: "image-trio",
  params: {
    features: [
      { title: "Merino", body: "Soft." },
      { title: "Tree", body: "Breezy." },
      { title: "Cane", body: "Light." },
    ],
  },
};

function composeFilled(sections: DraftSectionPlan[]): Operation[] {
  const [draft] = buildComposedDrafts({
    sourceDoc: createEmptyDocument(),
    command: resolveCreateDraftCommand({ drafts: [{ sections }] }),
    shouldCarryOverSourceCopy: false,
    random: createSeededRandom(5),
  });
  let count = 0;
  let sectionCount = 0;
  const filled = draft!.ops.map((op) => {
    if (op.name !== "addSection" || op.children === undefined) return op;
    sectionCount += 1;
    if (sectionCount === 1) return op;
    const children = op.children.map((block): Block => {
      if (block.type !== "image" || block.properties.role === "logo" || block.properties.divider !== undefined) return block;
      count += 1;
      return { ...block, properties: { ...block.properties, src: `https://cdn.test/shoe-${count}.jpg` } };
    });
    return { ...op, children };
  });
  /*
    As on the MCP path: the trio's arches have already gone (no analysis
    says they suit), leaving level 4:5 tiles.
  */
  return settleImageMasks({ ops: filled, safeZones: new Map() });
}

function photos(ops: Operation[]): ImageBlock[] {
  return ops.slice(ops.findIndex((op) => op.name === "addSection") + 1).flatMap((op) =>
    op.name === "addSection"
      ? (op.children ?? []).filter(
          (block): block is ImageBlock =>
            block.type === "image" && block.properties.role !== "logo" && block.properties.divider === undefined,
        )
      : [],
  );
}

const SHOE: ImageSafeZone = {
  regions: { text: [], faces: [], logo: [], subject: [{ x: 0.075, y: 0.325, width: 0.85, height: 0.35 }] },
  focalPoint: { x: 0.5, y: 0.5 },
  width: 1024,
  height: 1024,
  isPhoto: true,
};

function zonesFor(ops: Operation[], zone: ImageSafeZone): Map<string, ImageSafeZone> {
  return new Map(photos(ops).map((image) => [image.properties.src, zone] as const));
}

describe("product shots on a plain backdrop are cropped in to the product", () => {
  it("shows a square shot of a shoe on white as a wide hero around the shoe", () => {
    const ops = composeFilled([header, hero, footer]);
    const zones = zonesFor(ops, SHOE);
    const [lead] = photos(cropPlainBackdropsToSubject({ ops, safeZones: zones, plainBackdropSrcs: new Set(zones.keys()) }));
    expect(lead!.properties.aspect).toBe("16:9");
    expect(lead!.properties.focalPoint!.y).toBeCloseTo(0.5, 2);
  });

  it("crops every tile of a row to the same proportion", () => {
    const ops = composeFilled([header, trio, footer]);
    const zones = zonesFor(ops, SHOE);
    const tiles = photos(cropPlainBackdropsToSubject({ ops, safeZones: zones, plainBackdropSrcs: new Set(zones.keys()) }));
    expect(tiles).toHaveLength(3);
    expect(new Set(tiles.map((tile) => tile.properties.aspect))).toEqual(new Set(["16:9"]));
  });

  it("leaves the row as it is when one tile's backdrop is not known to be plain", () => {
    const ops = composeFilled([header, trio, footer]);
    const zones = zonesFor(ops, SHOE);
    const before = photos(ops).map((tile) => tile.properties.aspect);
    const plain = new Set([...zones.keys()].slice(0, 2));
    const after = photos(cropPlainBackdropsToSubject({ ops, safeZones: zones, plainBackdropSrcs: plain }));
    expect(after.map((tile) => tile.properties.aspect)).toEqual(before);
  });

  it("never crops away words printed near the top of the shot", () => {
    const ops = composeFilled([header, hero, footer]);
    const withWords: ImageSafeZone = { ...SHOE, regions: { ...SHOE.regions, text: [{ x: 0.3, y: 0.04, width: 0.4, height: 0.06 }] } };
    const zones = zonesFor(ops, withWords);
    const [lead] = photos(cropPlainBackdropsToSubject({ ops, safeZones: zones, plainBackdropSrcs: new Set(zones.keys()) }));
    expect(lead!.properties.aspect).toBeUndefined();
  });

  it("leaves a shot whose product already fills the frame", () => {
    const ops = composeFilled([header, hero, footer]);
    const full: ImageSafeZone = { ...SHOE, regions: { ...SHOE.regions, subject: [{ x: 0.05, y: 0.05, width: 0.9, height: 0.9 }] } };
    const zones = zonesFor(ops, full);
    const [lead] = photos(cropPlainBackdropsToSubject({ ops, safeZones: zones, plainBackdropSrcs: new Set(zones.keys()) }));
    expect(lead!.properties.aspect).toBeUndefined();
  });
});
