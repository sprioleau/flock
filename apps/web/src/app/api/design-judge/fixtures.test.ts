import { describe, expect, it } from "vitest";
import { generateDocumentOutline } from "@flock/agent";
import { checkDocumentIntegrity, emailDocumentSchema, renderToHTML } from "@flock/email-sdk";
import { DESIGN_JUDGE_FIXTURES } from "./fixtures";

/*
  The eval fixtures must be real emails the route would accept, and their
  outlines must carry the evidence the judge is asked to find, so a live
  eval failure means the judge missed it rather than that it was not there.
*/

function outlineOf(name: string): string {
  const fixture = DESIGN_JUDGE_FIXTURES.find((candidate) => candidate.name === name)!;
  return generateDocumentOutline({ doc: fixture.doc, options: { depth: "full", maxTextChars: 140 } });
}

describe("design judge eval fixtures", () => {
  it.each(DESIGN_JUDGE_FIXTURES.map((fixture) => [fixture.name, fixture] as const))(
    "%s is a valid, renderable email",
    async (_name, fixture) => {
      expect(emailDocumentSchema.safeParse(fixture.doc).success).toBe(true);
      expect(checkDocumentIntegrity(fixture.doc).errors).toEqual([]);
      for (const blockId of fixture.expectedBlockIds) {
        expect(fixture.doc[blockId]).toBeDefined();
      }
      expect((await renderToHTML(fixture.doc)).length).toBeGreaterThan(500);
    },
  );

  it("covers every problem from manual testing, plus a clean email", () => {
    expect(DESIGN_JUDGE_FIXTURES.map((fixture) => fixture.name)).toEqual([
      "clean",
      "mixed-alignment-hero",
      "utility-copy-as-body",
      "sliver-crop",
      "placeholder-images",
      "repeated-headline",
      "monotonous-no-cta-no-frame",
    ]);
    expect(DESIGN_JUDGE_FIXTURES.filter((fixture) => fixture.expectedVerdict === "pass")).toHaveLength(1);
  });

  it("exposes each problem in the outline the judge reads", () => {
    expect(outlineOf("mixed-alignment-hero")).toMatch(/txt_head text h1 .*textAlign=center/);
    expect(outlineOf("mixed-alignment-hero")).toMatch(/txt_body text p .*textAlign=left/);
    expect(outlineOf("utility-copy-as-body")).toContain("View in browser");
    expect(outlineOf("sliver-crop")).toMatch(/img_shot image .*w=90/);
    expect(outlineOf("placeholder-images")).toContain("placehold.co");
    expect(outlineOf("repeated-headline").match(/Meet the Trail Runner/g)).toHaveLength(2);
    expect(outlineOf("monotonous-no-cta-no-frame")).not.toMatch(/btn_|img_/);
  });
});
