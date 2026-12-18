import { blockSchema, type Block } from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import { buildModule, cutKey, listCuts, moduleSpecSchema, ModuleBuildError, nearestAspect, type ModuleSpec } from "./build-module";

const PHOTO_A = { sectionId: "s1", box: { x: 0.05, y: 0.1, width: 0.42, height: 0.8 }, alt: "Juice pouring" };
const PHOTO_B = { sectionId: "s1", box: { x: 0.53, y: 0.1, width: 0.42, height: 0.8 }, alt: "Ginger and lemons" };
const LETTERING = { sectionId: "s0", box: { x: 0.1, y: 0.1, width: 0.8, height: 0.5 }, alt: "Theme is vegetables" };

const SPEC: ModuleSpec = moduleSpecSchema.parse({
  items: [
    { art: LETTERING, widthPercent: 80 },
    { photos: [PHOTO_A, PHOTO_B], radius: 16, borderColor: "#1f1f1f", borderWidth: 2 },
    { heading: "Ginger turmeric shot", level: 2, color: "#1f3d2b", fontFamily: "'Courier New', monospace", uppercase: true, fontSize: 22 },
    { text: "Try this warming, spicy shot.\n\nIt tastes amazing.", color: "#1f3d2b" },
    { button: { label: "Cheers", href: "https://graza.test", fill: "#d4e157", textColor: "#1f3d2b", borderColor: "#1f3d2b", borderWidth: 2, radius: 999 } },
    { spacer: 16 },
  ],
});

function cuts() {
  return new Map(listCuts(SPEC).map((cut, index) => [cutKey(cut), { url: `https://cdn.test/cut-${index}.png`, widthPx: 250 }]));
}

describe("listCuts", () => {
  it("lists every rectangle once", () => {
    expect(listCuts(SPEC)).toHaveLength(3);
    const doubled = moduleSpecSchema.parse({ items: [{ photos: [PHOTO_A] }, { photos: [PHOTO_A] }] });
    expect(listCuts(doubled)).toHaveLength(1);
  });
});

describe("buildModule", () => {
  it("builds a valid live section on the band color", () => {
    const { section, children } = buildModule({ spec: SPEC, background: "#ffd60a", cuts: cuts() });
    expect(section.properties.innerBackgroundColor).toBe("#ffd60a");
    expect(section.childrenIds).toHaveLength(6);
    for (const block of [section, ...children]) {
      expect(blockSchema.safeParse(block).success, JSON.stringify(block)).toBe(true);
    }
    const ids = new Set([section.id, ...children.map((block) => block.id)]);
    expect(ids.size).toBe(children.length + 1);
  });

  it("frames photos side by side and never shows a cut wider than it is", () => {
    const { children } = buildModule({ spec: SPEC, background: null, cuts: cuts() });
    const photos = children.filter((block): block is Extract<Block, { type: "image" }> => block.type === "image" && block.properties.alt !== LETTERING.alt);
    expect(photos).toHaveLength(2);
    for (const photo of photos) {
      expect(photo.properties).toMatchObject({ borderRadius: 16, borderWidth: 2, borderColor: "#1f1f1f", borderStyle: "solid" });
      expect(photo.properties.width).toBeLessThanOrEqual(250);
    }
    const columns = children.filter((block) => block.type === "column");
    expect(columns.map((column) => column.type === "column" && column.properties.widthPercent).reduce((sum, value) => Number(sum) + Number(value), 0)).toBeCloseTo(100);
  });

  it("runs a photo cut across the whole slice edge to edge, while copy keeps its margins", () => {
    const fullWidth = { sectionId: "s1", box: { x: 0, y: 0, width: 1, height: 1 }, alt: "Surfer on a wave" };
    const spec = moduleSpecSchema.parse({
      items: [{ photos: [fullWidth] }, { spacer: 32 }, { heading: "Give them what they want", level: 1 }, { button: { label: "Shop", fill: "#f2634b", textColor: "#ffffff" } }],
    });
    const wide = new Map([[cutKey(fullWidth), { url: "https://cdn.test/hero.jpg", widthPx: 600, heightPx: 400 }]]);
    const { section, children } = buildModule({ spec, background: "#212428", cuts: wide });
    expect(section.properties).toMatchObject({ paddingLeft: 0, paddingRight: 0, paddingTop: 0 });
    const photo = children.find((block) => block.type === "image")!;
    expect(photo.properties).toMatchObject({ width: 600, paddingLeft: 0, paddingRight: 0, paddingTop: 0 });
    for (const block of children.filter((child) => child.type !== "image" && child.type !== "spacer")) {
      expect(block.properties).toMatchObject({ paddingLeft: 24, paddingRight: 24 });
    }
    for (const block of [section, ...children]) {
      expect(blockSchema.safeParse(block).success, JSON.stringify(block)).toBe(true);
    }
  });

  it("sets **double-starred** words in rebuilt copy in bold, not as literal stars", () => {
    const spec = moduleSpecSchema.parse({ items: [{ text: "**16.7M** Display Colors", color: "#222222" }] });
    const { children } = buildModule({ spec, background: null, cuts: new Map() });
    const text = children.find((block) => block.type === "text")!;
    const runs = (text.properties as { text: { content: Array<{ content: Array<{ text: string; marks?: Array<{ type: string }> }> }> } }).text.content[0]!.content;
    expect(runs.map((run) => run.text)).toEqual(["16.7M", " Display Colors"]);
    expect(runs[0]!.marks!.some((mark) => mark.type === "bold")).toBe(true);
  });

  it("leaves a module of inset photos on the section's own margins", () => {
    const { section } = buildModule({ spec: SPEC, background: null, cuts: cuts() });
    expect(section.properties.paddingLeft).toBeUndefined();
  });

  it("gives a photo pair one shared proportion so later photos line up", () => {
    const tall = new Map(listCuts(SPEC).map((cut) => [cutKey(cut), { url: "https://cdn.test/a.jpg", widthPx: 250, heightPx: 310 }]));
    const { children } = buildModule({ spec: SPEC, background: null, cuts: tall });
    const aspects = children.filter((block) => block.type === "image" && block.properties.alt !== LETTERING.alt).map((block) => block.type === "image" && block.properties.aspect);
    expect(aspects).toEqual(["4:5", "4:5"]);
    expect(nearestAspect(1.02)).toBe("1:1");
    expect(nearestAspect(1.7)).toBe("16:9");
  });

  it("sets copy in the slice's type and the button in its colors", () => {
    const { children } = buildModule({ spec: SPEC, background: null, cuts: cuts() });
    const heading = children.find((block) => block.type === "text" && block.properties.text.content[0]?.type === "heading");
    expect(heading?.type === "text" && heading.properties.textTransform).toBe("uppercase");
    expect(JSON.stringify(heading)).toContain("'Courier New', monospace");
    expect(JSON.stringify(heading)).toContain("22px");
    const body = children.find((block) => block.type === "text" && block.properties.text.content.length === 3);
    expect(body?.type === "text" && body.properties.text.content.map((node) => node.content?.length ?? 0)).toEqual([1, 0, 1]);
    const button = children.find((block) => block.type === "button");
    expect(button?.properties).toMatchObject({ label: "Cheers", backgroundColor: "#d4e157", borderRadius: 999, borderSize: 2, borderColor: "#1f3d2b" });
  });

  it("refuses a spec whose cut was not uploaded", () => {
    expect(() => buildModule({ spec: SPEC, background: null, cuts: new Map() })).toThrow(ModuleBuildError);
  });

  it("refuses boxes that run off the slice", () => {
    expect(moduleSpecSchema.safeParse({ items: [{ photos: [{ ...PHOTO_A, box: { x: 0.8, y: 0, width: 0.5, height: 1 } }] }] }).success).toBe(false);
  });
});
