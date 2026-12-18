import { describe, expect, it } from "vitest";
import { applyOperations } from "../operations/apply";
import type { AddSectionOperation, Operation } from "../operations/ops";
import { renderToHTML } from "../render/render-to-html";
import type { Block, SectionBlock } from "../schema/blocks";
import type { RandomFn } from "../schema/ids";
import { createEmptyDocument, type EmailDocument } from "../store/document";
import { insertAutoDividers } from "./auto-dividers";
import { getDividerImage, getTopLevelSections } from "./divider-section";
import { suppressHairlinesAtShapedDividers } from "./hairlines";

function createSeededRandom(seed = 5): RandomFn {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

/*
  A section holding a text block, with an optional hairline before or after
  it: the shape the "separate sections" rule and the footer's top rule make.
*/
function sectionWithHairlines({
  suffix,
  color,
  index,
  hasLeadingHairline = false,
  hasTrailingHairline = false,
}: {
  suffix: string;
  color: string;
  index: number;
  hasLeadingHairline?: boolean;
  hasTrailingHairline?: boolean;
}): AddSectionOperation {
  const id = `sec_${suffix}`;
  const text = {
    id: `spc_${suffix}`,
    type: "spacer",
    parentId: id,
    childrenIds: [],
    properties: { height: 24 },
  } as unknown as Block;
  const rule = (marker: string) =>
    ({ id: `div_${suffix.slice(0, 3)}${marker}`, type: "divider", parentId: id, childrenIds: [], properties: {} }) as unknown as Block;
  const children = [
    ...(hasLeadingHairline ? [rule("a")] : []),
    text,
    ...(hasTrailingHairline ? [rule("z")] : []),
  ];
  return {
    name: "addSection",
    index,
    section: {
      id,
      type: "section",
      parentId: "root",
      childrenIds: children.map((child) => child.id),
      properties: { innerBackgroundColor: color },
    } as unknown as SectionBlock,
    children,
  };
}

function buildDoc(ops: Operation[]): EmailDocument {
  const built = applyOperations(createEmptyDocument(), ops);
  if (!built.isOk) {
    throw new Error(JSON.stringify(built).slice(0, 600));
  }
  return built.doc;
}

function getHairlineCount(doc: EmailDocument): number {
  return Object.values(doc).filter((block) => block.type === "divider").length;
}

describe("hairlines beside a shaped divider", () => {
  const draftOps: Operation[] = [
    sectionWithHairlines({ suffix: "top1", color: "#ffffff", index: 0, hasTrailingHairline: true }),
    sectionWithHairlines({ suffix: "ft01", color: "#c8102e", index: 1, hasLeadingHairline: true }),
  ];

  it("drops the closing rule above and the opening rule below when a draft gets a divider", () => {
    const { ops, dividerCount } = insertAutoDividers({
      ops: draftOps,
      style: { shape: "slant", direction: "down" },
      globals: undefined,
      usedIds: new Set(),
      random: createSeededRandom(),
    });
    expect(dividerCount).toBe(1);
    const doc = buildDoc(ops);
    const sections = getTopLevelSections(doc);
    expect(sections.map((section) => (getDividerImage(doc, section) === null ? section.id : "shaped"))).toEqual([
      "sec_top1",
      "shaped",
      "sec_ft01",
    ]);
    expect(getHairlineCount(doc)).toBe(0);
    expect(doc.spc_top1).toBeDefined();
    expect(doc.spc_ft01).toBeDefined();
  });

  it("keeps a hairline that does not touch a shaped divider", () => {
    const ops: Operation[] = [
      sectionWithHairlines({ suffix: "top1", color: "#ffffff", index: 0, hasLeadingHairline: true }),
      sectionWithHairlines({ suffix: "ft01", color: "#c8102e", index: 1, hasTrailingHairline: true }),
    ];
    const { ops: result } = insertAutoDividers({
      ops,
      style: { shape: "slant", direction: "down" },
      globals: undefined,
      usedIds: new Set(),
      random: createSeededRandom(),
    });
    expect(getHairlineCount(buildDoc(result))).toBe(2);
  });

  it("removes the hairline sandwich from a finished document, so a hand edit cannot bring it back", () => {
    const { ops } = insertAutoDividers({
      ops: draftOps,
      style: { shape: "wave", direction: "down" },
      globals: undefined,
      usedIds: new Set(),
      random: createSeededRandom(),
    });
    /*
      Rebuild the sandwich as an edit would: the plain sections with their
      rules, and the shaped divider between them.
    */
    const shaped = ops.find(
      (op) => op.name === "addSection" && op.children?.some((child) => child.type === "image"),
    ) as AddSectionOperation;
    const doc = buildDoc([
      sectionWithHairlines({ suffix: "top1", color: "#ffffff", index: 0, hasTrailingHairline: true }),
      { ...shaped, index: 1 },
      sectionWithHairlines({ suffix: "ft01", color: "#c8102e", index: 2, hasLeadingHairline: true }),
    ]);
    expect(getHairlineCount(doc)).toBe(2);
    const cleaned = suppressHairlinesAtShapedDividers(doc);
    expect(getHairlineCount(cleaned)).toBe(0);
    expect(getTopLevelSections(cleaned)).toHaveLength(3);
    expect(suppressHairlinesAtShapedDividers(cleaned)).toBe(cleaned);
  });

  it("leaves no rule in the rendered email of a hairline sandwich", async () => {
    const shapedDoc = buildDoc([
      sectionWithHairlines({ suffix: "top1", color: "#ffffff", index: 0, hasTrailingHairline: true }),
      sectionWithHairlines({ suffix: "ft01", color: "#c8102e", index: 1, hasLeadingHairline: true }),
    ]);
    const { ops } = insertAutoDividers({
      ops: [
        sectionWithHairlines({ suffix: "top1", color: "#ffffff", index: 0 }),
        sectionWithHairlines({ suffix: "ft01", color: "#c8102e", index: 1 }),
      ],
      style: { shape: "slant", direction: "down" },
      globals: undefined,
      usedIds: new Set(),
      random: createSeededRandom(),
    });
    const shaped = ops.find(
      (op) => op.name === "addSection" && op.children?.some((child) => child.type === "image"),
    ) as AddSectionOperation;
    const sandwich = buildDoc([
      sectionWithHairlines({ suffix: "top1", color: "#ffffff", index: 0, hasTrailingHairline: true }),
      { ...shaped, index: 1 },
      sectionWithHairlines({ suffix: "ft01", color: "#c8102e", index: 2, hasLeadingHairline: true }),
    ]);
    const plainHtml = await renderToHTML(shapedDoc);
    const sandwichHtml = await renderToHTML(sandwich);
    expect(plainHtml).toContain("<hr");
    expect(sandwichHtml).not.toContain("<hr");
  });

  it("removes a section that held nothing but a rule", () => {
    const rule = sectionWithHairlines({ suffix: "rul1", color: "#ffffff", index: 1 });
    const ruleOnly: AddSectionOperation = {
      ...rule,
      section: { ...rule.section, childrenIds: ["div_on01"] as unknown as SectionBlock["childrenIds"] },
      children: [{ id: "div_on01", type: "divider", parentId: "sec_rul1", childrenIds: [], properties: {} } as unknown as Block],
    };
    const { ops } = insertAutoDividers({
      ops: [
        sectionWithHairlines({ suffix: "top1", color: "#ffffff", index: 0 }),
        ruleOnly,
        sectionWithHairlines({ suffix: "ft01", color: "#c8102e", index: 2 }),
      ],
      style: { shape: "curve", direction: "down" },
      globals: undefined,
      usedIds: new Set(),
      random: createSeededRandom(),
    });
    const doc = buildDoc(ops);
    expect(doc.sec_rul1).toBeUndefined();
    expect(getHairlineCount(doc)).toBe(0);
  });
});
