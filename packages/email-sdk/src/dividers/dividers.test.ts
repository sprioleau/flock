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
import { getDividerImage, getTopLevelSections } from "./divider-section";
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

  it("refuses to stack a second divider on the same seam and names a missing section", () => {
    const first = dispatchContentAction({
      registry: emailActionRegistry,
      doc: createRedBandDocument(),
      name: "addSectionDivider",
      input: { name: "addSectionDivider", afterSectionId: "sec_a1b2", shape: "wave", direction: "up" },
      context: agentContext,
    });
    if (!first.isOk) throw new Error("first divider failed");
    const stacked = dispatchContentAction({
      registry: emailActionRegistry,
      doc: first.doc,
      name: "addSectionDivider",
      input: { name: "addSectionDivider", afterSectionId: "sec_a1b2", shape: "wave", direction: "up" },
      context: agentContext,
    });
    expect(stacked.isOk).toBe(false);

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
});
