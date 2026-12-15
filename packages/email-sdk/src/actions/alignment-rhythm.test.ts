import { describe, expect, it } from "vitest";
import { buildComposedDrafts, resolveCreateDraftCommand, type DraftSectionPlan } from "./compose-draft";
import { countAlignmentZigzags, readSectionSides } from "./alignment-rhythm";
import type { Operation } from "../operations/ops";
import { createEmptyDocument } from "../store/document";

/*
  Owner, calibration round 2: "alignment zigzag (left hero, centered text,
  right image)". A composed draft never makes the eye swing left, centre and
  right across three neighbouring bands.
*/

function createSeededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

const SITE = "https://shop.example.com";
const LONG =
  "Every loaf is shaped by hand the night before and baked at dawn, so the crust is still crackling when you pick it up on the way to work in the morning.";

const header: DraftSectionPlan = { templateId: "header", params: { brandName: "Juniper", navLinks: [] } };
const footer: DraftSectionPlan = { templateId: "footer", params: { companyName: "Juniper" } };

function compose(sections: DraftSectionPlan[]): Operation[] {
  const [draft] = buildComposedDrafts({
    sourceDoc: createEmptyDocument(),
    command: resolveCreateDraftCommand({ drafts: [{ sections }] }),
    shouldCarryOverSourceCopy: false,
    random: createSeededRandom(7),
  });
  return draft!.ops;
}

function bodySides(ops: Operation[]) {
  const sections = ops.flatMap((op) => (op.name === "addSection" ? [op] : []));
  return sections.slice(1, -1).flatMap((op) => readSectionSides(op, undefined));
}

describe("alignment rhythm", () => {
  it("mirrors a split lead rather than zigzag from it through centred type to photo rows", () => {
    const ops = compose([
      header,
      {
        templateId: "hero-split",
        params: { headline: "Fresh bread daily", body: "Shaped by hand, baked at dawn.", imageAlt: "Bread", ctaLabel: "Order", ctaHref: SITE },
      },
      { templateId: "cta", params: { headline: "Skip the line", body: "Pre-order online and walk in.", ctaLabel: "Pre-order", ctaHref: SITE } },
      {
        templateId: "image-rows",
        params: {
          features: [
            { title: "Bread", body: LONG },
            { title: "Pastry", body: LONG },
          ],
        },
      },
      footer,
    ]);
    const sides = bodySides(ops);
    expect(sides).toContain("center");
    expect(countAlignmentZigzags(sides)).toBe(0);
  });

  it("counts a left, centre, right run as one zigzag", () => {
    expect(countAlignmentZigzags(["left", "center", "right"])).toBe(1);
    expect(countAlignmentZigzags(["left", "left", "center", "center", "left"])).toBe(0);
  });
});
