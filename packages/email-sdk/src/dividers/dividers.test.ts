import { describe, expect, it } from "vitest";
import { emailActionRegistry } from "../actions/builtins";
import type { ActionContext } from "../actions/context";
import { dispatchContentAction } from "../actions/registry";
import { applyOperation, applyOperations } from "../operations/apply";
import type { AddSectionOperation, Operation } from "../operations/ops";
import { renderToHTML } from "../render/render-to-html";
import type { ImageBlock, SectionBlock } from "../schema/blocks";
import type { RandomFn } from "../schema/ids";
import { createEmptyDocument, createSampleDocument, type EmailDocument } from "../store/document";
import { checkDocumentIntegrity } from "../store/integrity";
import { insertAutoDividers, MAX_AUTO_DIVIDERS_PER_DRAFT } from "./auto-dividers";
import { buildInsertDividerOperation, getDividerImage, getTopLevelSections } from "./divider-section";
import {
  buildDividerImageUrl,
  decodeDividerFileName,
  DEFAULT_DIVIDER_SPEC,
  encodeDividerFileName,
  getDividerAngleDegrees,
  getDividerDepthForAngle,
  type DividerSpec,
} from "./divider-spec";
import { buildDividerEdge, buildDividerSvg } from "./divider-svg";

function createSeededRandom(seed = 11): RandomFn {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

const agentContext: ActionContext = {
  caller: "tool",
  authorId: "agent_thread_1",
  author: "agent",
  batchId: "batch_1",
  threadId: "thread_1",
};

/*
  The sample document with its middle section painted a brand red, so both
  of its seams separate clearly different colors.
*/
function createRedBandDocument(): EmailDocument {
  const doc = createSampleDocument();
  const middle = doc.sec_c3d4 as SectionBlock;
  doc.sec_c3d4 = { ...middle, properties: { ...middle.properties, innerBackgroundColor: "#C8102E" } };
  return doc;
}

describe("divider URLs", () => {
  it("round-trips a spec through its file name, accent line included", () => {
    const spec: DividerSpec = { ...DEFAULT_DIVIDER_SPEC, lineColor: "#ffcc00", lineWidth: 3 };
    expect(decodeDividerFileName(encodeDividerFileName(spec))).toEqual(spec);
    expect(buildDividerImageUrl(spec)).toBe(
      "https://flockto.email/d/v1/slant-down-40-6-111827-ffffff-ffcc00-3.png",
    );
  });

  it("gives one picture exactly one URL", () => {
    /*
      A valid spec spelled another way (leading zero, uppercase hex) would
      cache the same picture twice, and out-of-range values would let anyone
      ask the server for huge images.
    */
    expect(decodeDividerFileName("slant-down-040-6-111827-ffffff.png")).toBeNull();
    expect(decodeDividerFileName("slant-down-40-6-111827-FFFFFF.png")).toBeNull();
    expect(decodeDividerFileName("slant-down-999-6-111827-ffffff.png")).toBeNull();
    expect(decodeDividerFileName("spiral-down-40-6-111827-ffffff.png")).toBeNull();
    expect(decodeDividerFileName("slant-down-40-6-111827-ffffff.png")).not.toBeNull();
  });

  it("converts a slant's depth to and from its angle", () => {
    expect(getDividerAngleDegrees(40)).toBe(3.8);
    expect(getDividerDepthForAngle(3.8)).toBe(40);
  });
});

describe("divider drawing", () => {
  it("draws a 2x picture of the top color over the bottom color", () => {
    const svg = buildDividerSvg({ ...DEFAULT_DIVIDER_SPEC, topColor: "#c8102e", bottomColor: "#ffffff" });
    expect(svg).toContain('width="1200" height="80"');
    expect(svg).toContain('fill="#ffffff"');
    expect(svg).toContain('fill="#c8102e"');
  });

  it("slopes a down slant from the top left to the bottom right and mirrors it up", () => {
    const down = buildDividerEdge({ ...DEFAULT_DIVIDER_SPEC, direction: "down" });
    expect(down[0]).toEqual({ x: 0, y: 0 });
    expect(down.at(-1)).toEqual({ x: 600, y: 40 });
    const up = buildDividerEdge({ ...DEFAULT_DIVIDER_SPEC, direction: "up" });
    expect(up[0]).toEqual({ x: 0, y: 40 });
    expect(up.at(-1)).toEqual({ x: 600, y: 0 });
  });

  it("draws as many teeth as asked and keeps the edge inside the picture", () => {
    const zigzag = buildDividerEdge({ ...DEFAULT_DIVIDER_SPEC, shape: "zigzag", count: 5, depth: 20 });
    expect(zigzag.filter((point) => point.y === 20)).toHaveLength(5);
    const wave = buildDividerEdge({ ...DEFAULT_DIVIDER_SPEC, shape: "wave", count: 3, depth: 24, lineColor: "#000000", lineWidth: 4 });
    for (const point of wave) {
      expect(point.y).toBeGreaterThanOrEqual(2);
      expect(point.y).toBeLessThanOrEqual(26);
    }
  });
});

describe("addSectionDivider", () => {
  it("puts one divider in the seam, colored from the sections on either side, as one undo step", () => {
    const doc = createRedBandDocument();
    const result = dispatchContentAction({
      registry: emailActionRegistry,
      doc,
      name: "addSectionDivider",
      input: { name: "addSectionDivider", afterSectionId: "sec_a1b2", shape: "slant", direction: "down" },
      context: agentContext,
    });
    expect(result.isOk).toBe(true);
    if (!result.isOk) return;
    expect(checkDocumentIntegrity(result.doc).errors).toEqual([]);

    const sections = getTopLevelSections(result.doc);
    expect(sections.map((section) => section.id)[0]).toBe("sec_a1b2");
    expect(sections[2]!.id).toBe("sec_c3d4");
    const image = getDividerImage(result.doc, sections[1]!);
    expect(image?.properties.divider).toMatchObject({
      shape: "slant",
      direction: "down",
      topColor: "#ffffff",
      bottomColor: "#c8102e",
    });
    expect(sections[1]!.properties).toMatchObject({ paddingTop: 0, paddingBottom: 0, paddingLeft: 0, paddingRight: 0 });

    const undone = applyOperation(result.doc, result.inverse);
    expect(undone.isOk && undone.doc).toEqual(doc);
  });

  it("changes the divider already on a seam instead of stacking a second one, and names a missing section", () => {
    const first = dispatchContentAction({
      registry: emailActionRegistry,
      doc: createRedBandDocument(),
      name: "addSectionDivider",
      input: { name: "addSectionDivider", afterSectionId: "sec_a1b2", shape: "wave", direction: "up" },
      context: agentContext,
    });
    if (!first.isOk) throw new Error("first divider failed");
    const again = dispatchContentAction({
      registry: emailActionRegistry,
      doc: first.doc,
      name: "addSectionDivider",
      input: { name: "addSectionDivider", afterSectionId: "sec_a1b2", shape: "zigzag", direction: "down" },
      context: agentContext,
    });
    expect(again.isOk).toBe(true);
    if (!again.isOk) return;
    const dividers = getTopLevelSections(again.doc).flatMap((section) => {
      const image = getDividerImage(again.doc, section);
      return image === null ? [] : [image.properties.divider!];
    });
    expect(dividers).toHaveLength(1);
    expect(dividers[0]).toMatchObject({ shape: "zigzag", direction: "down" });

    const missing = dispatchContentAction({
      registry: emailActionRegistry,
      doc: createRedBandDocument(),
      name: "addSectionDivider",
      input: { name: "addSectionDivider", afterSectionId: "sec_zzzz", shape: "slant", direction: "down" },
      context: agentContext,
    });
    expect(missing.isOk).toBe(false);
    if (missing.isOk) return;
    expect(missing.errors[0]?.code).toBe("target_not_found");
  });

  it("renders the picture its spec describes, not whatever src says", async () => {
    const result = dispatchContentAction({
      registry: emailActionRegistry,
      doc: createRedBandDocument(),
      name: "addSectionDivider",
      input: { name: "addSectionDivider", afterSectionId: "sec_a1b2", shape: "curve", direction: "down" },
      context: agentContext,
    });
    if (!result.isOk) throw new Error("divider failed");
    const dividerSection = getTopLevelSections(result.doc)[1]!;
    const image = getDividerImage(result.doc, dividerSection)!;
    const stale: ImageBlock = { ...image, properties: { ...image.properties, src: "https://example.com/old.png" } };
    const html = await renderToHTML({ ...result.doc, [image.id]: stale });
    expect(html).toContain(buildDividerImageUrl(image.properties.divider!));
    expect(html).not.toContain("https://example.com/old.png");
  });
});

const PHOTO_URL = "https://example.com/hero.jpg";

function createPhotoDocument(): EmailDocument {
  const doc = createRedBandDocument();
  const first = doc.sec_a1b2 as SectionBlock;
  doc.sec_a1b2 = { ...first, properties: { ...first.properties, backgroundImageUrl: PHOTO_URL, paddingBottom: 33 } };
  return doc;
}

function addCurve(doc: EmailDocument, input: Record<string, unknown> = {}) {
  const result = dispatchContentAction({
    registry: emailActionRegistry,
    doc,
    name: "addSectionDivider",
    input: { name: "addSectionDivider", sectionId: "sec_a1b2", edge: "bottom", shape: "curve", direction: "up", ...input },
    context: agentContext,
  });
  if (!result.isOk) throw new Error("divider failed");
  return { doc: result.doc, section: getTopLevelSections(result.doc)[1]! };
}

describe("rounder curves", () => {
  it("keeps today's arc without roundness and gets fuller as roundness grows", () => {
    const curve: DividerSpec = { ...DEFAULT_DIVIDER_SPEC, shape: "curve", direction: "down", depth: 100, count: 1 };
    const heightNearEdge = (spec: DividerSpec) => buildDividerEdge(spec)[60]!.y;
    expect(heightNearEdge(curve)).toBeCloseTo(100 * Math.sin(Math.PI * 0.1), 5);
    const [soft, full, dome] = [20, 80, 100].map((roundness) => heightNearEdge({ ...curve, roundness }));
    expect(full).toBeGreaterThan(soft!);
    expect(dome).toBeGreaterThan(full!);
    for (const roundness of [1, 80, 100]) {
      const edge = buildDividerEdge({ ...curve, roundness });
      expect(edge[0]!.y).toBeCloseTo(0, 5);
      expect(edge[300]!.y).toBeCloseTo(100, 5);
      expect(edge.at(-1)!.y).toBeCloseTo(0, 5);
    }
  });

  it("spells roundness in the URL only for a curve that has some", () => {
    const curve: DividerSpec = { ...DEFAULT_DIVIDER_SPEC, shape: "curve", count: 1, roundness: 80 };
    expect(encodeDividerFileName(curve)).toBe("curve-down-40-1-111827-ffffff-r80.png");
    expect(decodeDividerFileName(encodeDividerFileName(curve))).toEqual(curve);
    expect(encodeDividerFileName({ ...curve, roundness: 0 })).toBe("curve-down-40-1-111827-ffffff.png");
    expect(encodeDividerFileName({ ...curve, shape: "wave" })).toBe("wave-down-40-1-111827-ffffff.png");
    expect(decodeDividerFileName("curve-down-40-1-111827-ffffff-r0.png")).toBeNull();
    expect(decodeDividerFileName("curve-down-40-1-111827-ffffff-r101.png")).toBeNull();
    expect(decodeDividerFileName("wave-down-40-4-111827-ffffff-r80.png")).toBeNull();
  });
});

describe("dividers that cut into a photo", () => {
  it("leaves the photo's side undrawn and has one spelling for it", () => {
    const above: DividerSpec = { ...DEFAULT_DIVIDER_SPEC, topColor: "#e8790f", bottomColor: "#b3135e", cutsInto: "above" };
    expect(encodeDividerFileName(above)).toBe("slant-down-40-6-clear-b3135e.png");
    expect(encodeDividerFileName(decodeDividerFileName("slant-down-40-6-clear-b3135e.png")!)).toBe(
      "slant-down-40-6-clear-b3135e.png",
    );
    expect(buildDividerSvg(above)).not.toContain("#e8790f");
    expect(buildDividerSvg(above)).not.toContain("<rect");
    const below = buildDividerSvg({ ...above, cutsInto: "below" });
    expect(below).toContain("#e8790f");
    expect(below).not.toContain("#b3135e");
    expect(decodeDividerFileName("slant-down-40-6-clear-clear.png")).toBeNull();
  });

  it("cuts into the photo on its own, and draws inside the photo section", async () => {
    const { doc, section } = addCurve(createPhotoDocument());
    const image = getDividerImage(doc, section)!;
    expect(image.properties.divider).toMatchObject({ cutsInto: "above", bottomColor: "#c8102e" });
    const html = await renderToHTML(doc);
    const dividerUrl = buildDividerImageUrl(image.properties.divider!);
    expect(html.split(dividerUrl)).toHaveLength(2);
    /*
      The photo's own table is still open where the divider is drawn, and
      the padding moved to a cell inside it so the edge runs full width.
    */
    const fromPhoto = html.slice(html.indexOf(PHOTO_URL), html.indexOf(dividerUrl));
    expect(fromPhoto.split("</table>").length).toBeLessThan(fromPhoto.split("<table").length + 1);
    const photoTable = html.slice(html.lastIndexOf("<table", html.indexOf(PHOTO_URL)), html.indexOf(PHOTO_URL));
    expect(photoTable).not.toContain("33px");
    expect(fromPhoto).toContain("33px");
  });

  it("keeps a flat color when asked, or when there is no photo", async () => {
    const flat = addCurve(createPhotoDocument(), { cutIntoPhoto: false });
    expect(getDividerImage(flat.doc, flat.section)!.properties.divider).not.toHaveProperty("cutsInto");
    const plain = addCurve(createRedBandDocument());
    expect(getDividerImage(plain.doc, plain.section)!.properties.divider).not.toHaveProperty("cutsInto");
  });

  it("falls back to the photo side's color when the photo is removed", async () => {
    const { doc, section } = addCurve(createPhotoDocument());
    const first = doc.sec_a1b2 as SectionBlock;
    const properties = { ...first.properties };
    delete properties.backgroundImageUrl;
    const html = await renderToHTML({ ...doc, sec_a1b2: { ...first, properties } });
    const spec = getDividerImage(doc, section)!.properties.divider!;
    expect(section.properties.innerBackgroundColor).toBe(spec.topColor);
    expect(html).toContain(buildDividerImageUrl(spec));
    expect(html).toContain(`background-color:${spec.topColor}`);
  });
});

describe("automatic dividers in composed drafts", () => {
  function sectionOp({ id, innerBackgroundColor, index = 0 }: { id: string; innerBackgroundColor?: string; index?: number }): AddSectionOperation {
    return {
      name: "addSection",
      index,
      section: {
        id: id as SectionBlock["id"],
        type: "section",
        parentId: "root",
        childrenIds: [],
        properties: innerBackgroundColor === undefined ? {} : { innerBackgroundColor },
      },
    };
  }

  it("divides only contrasting seams, in one style, and keeps the draft buildable", () => {
    const ops: Operation[] = [
      { name: "applyTheme", globals: { contentBackgroundColor: "#ffffff" } },
      sectionOp({ id: "sec_head", index: 0 }),
      sectionOp({ id: "sec_hero", innerBackgroundColor: "#c8102e", index: 1 }),
      sectionOp({ id: "sec_body", innerBackgroundColor: "#fefefe", index: 2 }),
      sectionOp({ id: "sec_more", innerBackgroundColor: "#ffffff", index: 3 }),
    ];
    const { ops: result, dividerCount } = insertAutoDividers({
      ops,
      style: { shape: "slant", direction: "down" },
      globals: { contentBackgroundColor: "#ffffff" },
      usedIds: new Set(["root", "sec_head", "sec_hero", "sec_body", "sec_more"]),
      random: createSeededRandom(),
    });
    /*
      white → red and red → white get dividers; near-white → white does not.
    */
    expect(dividerCount).toBe(2);
    const built = applyOperations(createEmptyDocument(), result);
    expect(built.isOk).toBe(true);
    if (!built.isOk) return;
    const sections = getTopLevelSections(built.doc);
    expect(sections.map((section) => (getDividerImage(built.doc, section) === null ? section.id : "divider"))).toEqual([
      "sec_head",
      "divider",
      "sec_hero",
      "divider",
      "sec_body",
      "sec_more",
    ]);
    const directions = sections.flatMap((section) => getDividerImage(built.doc, section)?.properties.divider?.direction ?? []);
    expect(new Set(directions)).toEqual(new Set(["down"]));
  });

  it("stops after a few dividers and adds none when the draft opts out", () => {
    const stripes = Array.from({ length: 10 }, (_, index) =>
      sectionOp({ id: `sec_s${index}0a`, innerBackgroundColor: index % 2 === 0 ? "#000000" : "#ffffff", index }),
    );
    const capped = insertAutoDividers({
      ops: stripes,
      style: { shape: "zigzag", direction: "down" },
      globals: undefined,
      usedIds: new Set(),
      random: createSeededRandom(),
    });
    expect(capped.dividerCount).toBe(MAX_AUTO_DIVIDERS_PER_DRAFT);
    const none = insertAutoDividers({ ops: stripes, style: null, globals: undefined, usedIds: new Set() });
    expect(none.dividerCount).toBe(0);
    expect(none.ops).toEqual(stripes);
  });

  /*
    Owner, batch 04 (Starbucks C): a white panel between two waves on a
    green page. A shaped divider borders a brand-color band, never a white
    one.
  */
  it("never shapes the edge of a white band on a colored page", () => {
    const green = { contentBackgroundColor: "#006141" };
    const { dividerCount } = insertAutoDividers({
      ops: [
        sectionOp({ id: "sec_head", index: 0 }),
        sectionOp({ id: "sec_hero", innerBackgroundColor: "#ffffff", index: 1 }),
        sectionOp({ id: "sec_body", index: 2 }),
      ],
      style: { shape: "wave", direction: "down" },
      globals: green,
      usedIds: new Set(),
      random: createSeededRandom(),
    });
    expect(dividerCount).toBe(0);
  });

  /*
    Owner, batch 04: "do not overuse the wavy divider". One band gets the
    wave on both edges; no other seam does.
  */
  it("waves one band at most, on both of its edges", () => {
    const stripes = Array.from({ length: 6 }, (_, index) =>
      sectionOp({ id: `sec_w${index}0a`, innerBackgroundColor: index % 2 === 0 ? "#ffffff" : "#3c422e", index }),
    );
    const { ops, dividerCount } = insertAutoDividers({
      ops: stripes,
      style: { shape: "wave", direction: "down" },
      globals: undefined,
      usedIds: new Set(),
      random: createSeededRandom(),
    });
    expect(dividerCount).toBe(2);
    const built = applyOperations(createEmptyDocument(), ops);
    if (!built.isOk) throw new Error("not buildable");
    const order = getTopLevelSections(built.doc).map((section) =>
      getDividerImage(built.doc, section) === null ? section.id : "wave",
    );
    expect(order.slice(0, 5)).toEqual(["sec_w00a", "wave", "sec_w10a", "wave", "sec_w20a"]);
  });
});

/*
  The production failure (2026-12-10): a hero, a CURVE divider into a gray
  "Why You'll Love Them" band, and a SLANT on the band's bottom edge. The
  owner asked for a slant at the TOP of the band. The model could only say
  afterSectionId (the seam BELOW a section), named the band itself and hit
  the band's bottom slant: "There is already a divider next to section ...".
*/
describe("dividers on a section's top or bottom edge", () => {
  const HERO = "sec_a1b2";
  const BAND = "sec_c3d4";
  const NEXT = "sec_e5f6";

  function dispatchDivider(doc: EmailDocument, input: Record<string, unknown>) {
    return dispatchContentAction({
      registry: emailActionRegistry,
      doc,
      name: "addSectionDivider",
      input: { name: "addSectionDivider", ...input },
      context: agentContext,
    });
  }

  function listDividers(doc: EmailDocument): { sectionId: string; spec: DividerSpec; index: number }[] {
    return getTopLevelSections(doc).flatMap((section, index) => {
      const image = getDividerImage(doc, section);
      return image === null ? [] : [{ sectionId: section.id, spec: image.properties.divider!, index }];
    });
  }

  /*
    hero (white) → curve → gray band → slant → white section.
  */
  function createProductionDocument(): EmailDocument {
    const doc = createSampleDocument();
    const band = doc[BAND] as SectionBlock;
    doc[BAND] = { ...band, properties: { ...band.properties, innerBackgroundColor: "#d7d7d7" } };
    const curve = dispatchDivider(doc, { afterSectionId: HERO, shape: "curve", direction: "down" });
    if (!curve.isOk) throw new Error("curve failed");
    const slant = dispatchDivider(curve.doc, { sectionId: BAND, edge: "bottom", shape: "slant", direction: "up" });
    if (!slant.isOk) throw new Error("slant failed");
    return slant.doc;
  }

  it("builds the production layout: curve on the band's top edge, slant on its bottom edge", () => {
    const doc = createProductionDocument();
    expect(getTopLevelSections(doc).map((section) => section.id)[0]).toBe(HERO);
    expect(listDividers(doc).map((divider) => [divider.index, divider.spec.shape])).toEqual([
      [1, "curve"],
      [3, "slant"],
    ]);
    expect(getTopLevelSections(doc)[2]!.id).toBe(BAND);
  });

  it("puts a slant on the band's TOP edge by changing the curve already there", () => {
    const doc = createProductionDocument();
    const [curveBefore, slantBefore] = listDividers(doc);
    const result = dispatchDivider(doc, { sectionId: BAND, edge: "top", shape: "slant", direction: "down" });
    expect(result.isOk).toBe(true);
    if (!result.isOk) return;
    expect(checkDocumentIntegrity(result.doc).errors).toEqual([]);
    const after = listDividers(result.doc);
    expect(after).toHaveLength(2);
    expect(after[0]).toMatchObject({
      sectionId: curveBefore!.sectionId,
      index: 1,
      spec: { shape: "slant", direction: "down", topColor: "#ffffff", bottomColor: "#d7d7d7", depth: 40 },
    });
    expect(after[1]).toEqual(slantBefore);
    const undone = applyOperation(result.doc, result.inverse);
    expect(undone.isOk && undone.doc).toEqual(doc);
  });

  it("addresses the same seam as the hero's bottom edge or as the divider section itself", () => {
    const doc = createProductionDocument();
    const curveId = listDividers(doc)[0]!.sectionId;
    for (const target of [
      { sectionId: HERO, edge: "bottom" },
      { sectionId: curveId, edge: "bottom" },
      { sectionId: curveId, edge: "top" },
    ]) {
      const result = dispatchDivider(doc, { ...target, shape: "wave", direction: "down" });
      expect(result.isOk).toBe(true);
      if (!result.isOk) continue;
      const after = listDividers(result.doc);
      expect(after.map((divider) => divider.spec.shape)).toEqual(["wave", "slant"]);
      expect(after[0]!.sectionId).toBe(curveId);
    }
  });

  it("changes only the bottom slant when the model names the band's bottom edge (the exact production call)", () => {
    const doc = createProductionDocument();
    const result = dispatchDivider(doc, { afterSectionId: BAND, shape: "slant", direction: "down" });
    expect(result.isOk).toBe(true);
    if (!result.isOk) return;
    expect(listDividers(result.doc).map((divider) => [divider.spec.shape, divider.spec.direction])).toEqual([
      ["curve", "down"],
      ["slant", "down"],
    ]);
  });

  it("adds a new divider on an empty edge, right against the section, even when its other edge has one", () => {
    const doc = createProductionDocument();
    const result = dispatchDivider(doc, { sectionId: NEXT, edge: "bottom", shape: "slant", direction: "down" });
    expect(result.isOk).toBe(true);
    if (!result.isOk) return;
    const sections = getTopLevelSections(result.doc);
    expect(sections.at(-2)!.id).toBe(NEXT);
    expect(listDividers(result.doc)).toHaveLength(3);

    const fresh = createRedBandDocument();
    const top = dispatchDivider(fresh, { sectionId: "sec_c3d4", edge: "top", shape: "slant", direction: "down" });
    expect(top.isOk).toBe(true);
    if (!top.isOk) return;
    expect(getTopLevelSections(top.doc).map((section) => section.id)[0]).toBe("sec_a1b2");
    expect(getTopLevelSections(top.doc)[2]!.id).toBe("sec_c3d4");
    expect(listDividers(top.doc)[0]!.spec).toMatchObject({ topColor: "#ffffff", bottomColor: "#c8102e" });
  });

  it("keeps the depth, count and accent line a restyle does not mention", () => {
    const doc = createSampleDocument();
    const band = doc[BAND] as SectionBlock;
    doc[BAND] = { ...band, properties: { ...band.properties, innerBackgroundColor: "#d7d7d7" } };
    const first = dispatchDivider(doc, {
      sectionId: BAND,
      edge: "top",
      shape: "slant",
      direction: "down",
      depth: 80,
      lineColor: "#ff0000",
    });
    if (!first.isOk) throw new Error("first failed");
    const flipped = dispatchDivider(first.doc, { sectionId: BAND, edge: "top", shape: "slant", direction: "up" });
    if (!flipped.isOk) throw new Error("flip failed");
    expect(listDividers(flipped.doc)[0]!.spec).toMatchObject({
      direction: "up",
      depth: 80,
      lineColor: "#ff0000",
      lineWidth: 2,
    });
  });

  it("asks for the edge when the section is named without one", () => {
    const result = dispatchDivider(createProductionDocument(), { sectionId: BAND, shape: "slant", direction: "down" });
    expect(result.isOk).toBe(false);
    if (result.isOk) return;
    expect(result.errors[0]?.message).toMatch(/edge/);
  });

  it("the canvas seam button still refuses only the exact seam that has a divider", () => {
    const doc = createProductionDocument();
    const curveId = listDividers(doc)[0]!.sectionId;
    const onCurveSeam = buildInsertDividerOperation({ doc, afterSectionId: HERO, style: { shape: "slant", direction: "down" } });
    expect(onCurveSeam.isOk).toBe(false);
    if (!onCurveSeam.isOk) {
      expect(onCurveSeam.message).toContain(`between section "${HERO}" and section "${BAND}"`);
      expect(onCurveSeam.message).toContain(curveId);
    }
    const belowNext = buildInsertDividerOperation({ doc, afterSectionId: NEXT, style: { shape: "slant", direction: "down" } });
    expect(belowNext.isOk).toBe(true);
  });
});
