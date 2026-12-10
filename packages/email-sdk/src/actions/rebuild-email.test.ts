import { describe, expect, it } from "vitest";
import { applyOperations } from "../operations/apply";
import { ROOT_BLOCK_ID } from "../schema/ids";
import { createStarterDocument, type EmailDocument } from "../store/document";
import { getSectionTemplate } from "../sections/catalog";
import { editorEmailActions } from "./builtins";
import {
  buildEmailRebuild,
  rebuildEmailInputSchema,
  resolveRebuildEmailCommand,
} from "./rebuild-email";

function createSeededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function rootChildren(doc: EmailDocument): string[] {
  const root = doc[ROOT_BLOCK_ID];
  return root === undefined ? [] : [...(root.childrenIds as readonly string[])];
}

function allText(doc: EmailDocument): string {
  return JSON.stringify(doc);
}

/*
  The reported turn: "completely redesign this email" ended with one section
  and no header or footer. One rebuildEmail call must produce a whole email,
  in the draft on screen, keeping its theme.
*/
describe("rebuildEmail", () => {
  it("is a registered client-result editor action", () => {
    const action = editorEmailActions.find((candidate) => candidate.name === "rebuildEmail");
    expect(action).toBeDefined();
    expect(action?.resultSource).toBe("client");
  });

  it("tells the model to fix a design review once, without rebuilding again or mentioning it", () => {
    const action = editorEmailActions.find((candidate) => candidate.name === "rebuildEmail");
    expect(action?.description).toContain(
      'when its verdict is "fix", fix the high and medium findings ONCE with targeted edits',
    );
    expect(action?.description).toContain("do not call rebuildEmail again");
    expect(action?.description).toContain("do not mention the review unless the user asks");
  });

  it("replaces every existing section with a complete email (header, body, footer)", () => {
    const doc = createStarterDocument();
    const before = rootChildren(doc);
    expect(before.length).toBeGreaterThan(0);
    const input = rebuildEmailInputSchema.parse({
      sections: [
        { templateId: "hero", params: { headline: "Nature's greatest runner", body: "Lighter, softer, made from trees." } },
        { templateId: "cta", params: { headline: "Ready to run?", ctaLabel: "Shop now", ctaHref: "https://example.com" } },
      ],
      dividers: "none",
    });
    const rebuild = buildEmailRebuild({
      doc,
      command: resolveRebuildEmailCommand(input),
      random: createSeededRandom(7),
    });
    expect(rebuild.removedSectionCount).toBe(before.length);
    const applied = applyOperations(doc, rebuild.ops);
    expect(applied.isOk).toBe(true);
    if (!applied.isOk) return;
    const after = rootChildren(applied.doc);
    /*
      None of the old sections survive; header + hero + cta + footer at least.
    */
    expect(after.some((id) => before.includes(id))).toBe(false);
    expect(after.length).toBeGreaterThanOrEqual(3);
    expect(allText(applied.doc)).toContain("Nature's greatest runner");
    expect(rebuild.addedSectionCount).toBe(after.length);
  });

  it("keeps the draft's theme instead of re-applying one", () => {
    const doc = createStarterDocument();
    const rebuild = buildEmailRebuild({
      doc,
      command: resolveRebuildEmailCommand({ sections: [{ templateId: "hero", params: { headline: "Hi", body: "There" } }] }),
      random: createSeededRandom(3),
    });
    expect(rebuild.ops.some((op) => op.name === "applyTheme")).toBe(false);
    const applied = applyOperations(doc, rebuild.ops);
    expect(applied.isOk).toBe(true);
    if (!applied.isOk) return;
    expect(applied.doc[ROOT_BLOCK_ID]).toMatchObject({
      properties: { globals: (doc[ROOT_BLOCK_ID] as { properties: { globals: unknown } }).properties.globals },
    });
  });

  it("carries the current email's copy into sections the plan left empty", () => {
    const doc = createStarterDocument();
    const rebuild = buildEmailRebuild({
      doc,
      command: resolveRebuildEmailCommand({ sections: [{ templateId: "hero" }] }),
      random: createSeededRandom(11),
    });
    const applied = applyOperations(doc, rebuild.ops);
    expect(applied.isOk).toBe(true);
    expect(rebuild.composition.carriedOverSectionCount).toBeGreaterThan(0);
  });

  it("rejects an empty plan", () => {
    expect(rebuildEmailInputSchema.safeParse({ sections: [] }).success).toBe(false);
    expect(getSectionTemplate("hero")).toBeDefined();
  });
});

/*
  Reported on the first live redesign: the header's "View in browser" link
  became the new hero's body copy (a dead, unlinked line), and the split
  hero centred its headline over a left-aligned paragraph and button.
*/
describe("redesign polish", () => {
  it("never carries email chrome over as body copy", async () => {
    const { deriveDraftContentClues, isUtilityCopy } = await import("./compose-draft");
    expect(isUtilityCopy({ type: "paragraph" }, "View in browser")).toBe(true);
    expect(isUtilityCopy({ type: "paragraph" }, "Unsubscribe")).toBe(true);
    expect(
      isUtilityCopy(
        { type: "paragraph", content: [{ type: "text", text: "Read more", marks: [{ type: "link" }] }] },
        "Read more",
      ),
    ).toBe(true);
    expect(isUtilityCopy({ type: "paragraph" }, "Made from trees.")).toBe(false);
    const clues = deriveDraftContentClues(createStarterDocument());
    expect(clues.body ?? "").not.toMatch(/view in browser/i);
    const { isBodyCopy } = await import("./compose-draft");
    expect(isBodyCopy("INTRODUCING FLOCK")).toBe(false);
    expect(isBodyCopy("Describe the email you want and Flock builds it.")).toBe(true);
  });

  it("left-aligns the split hero's and product card's copy", () => {
    const paramsByTemplate: Record<string, Record<string, unknown>> = {
      "hero-split": { headline: "Headline", body: "Body" },
      product: { name: "Shoe", description: "Light", price: "$98" },
    };
    for (const [templateId, params] of Object.entries(paramsByTemplate)) {
      const template = getSectionTemplate(templateId)!;
      const built = template.build({
        params: template.paramsSchema.parse(params),
        random: createSeededRandom(5),
      });
      const text = built.children.find((block) => block.type === "text");
      expect(text?.properties).toMatchObject({ textAlign: "left" });
    }
  });
});
