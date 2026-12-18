import { describe, expect, it } from "vitest";
import {
  applyOperation,
  createDemoDocument,
  createEmptyDocument,
  getPreviewParams,
  SECTION_TEMPLATES,
  type EmailDocument,
  type SectionTemplate,
} from "@flock/email-sdk";
import { verifyMarkupLevel2 } from "./verify";

function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function buildTemplateDocument(templates: readonly SectionTemplate[]): EmailDocument {
  let doc = createEmptyDocument();
  templates.forEach((template, index) => {
    const params = template.paramsSchema.parse(getPreviewParams(template));
    const built = template.build({ params, random: seeded(index + 7) });
    const result = applyOperation(doc, { name: "addSection", section: built.section, index, children: built.children });
    if (!result.isOk) throw new Error(`${template.id}: ${result.errors.map((error) => error.message).join("; ")}`);
    doc = result.doc;
  });
  return doc;
}

describe("level 2 markup round trip", () => {
  it("holds for the SDK demo document", async () => {
    expect(await verifyMarkupLevel2(createDemoDocument())).toEqual([]);
  });

  it.each(SECTION_TEMPLATES.map((template) => [template.id, template] as const))(
    "holds for the %s section template",
    async (_id, template) => {
      expect(await verifyMarkupLevel2(buildTemplateDocument([template]))).toEqual([]);
    },
  );

  it("holds for every template in one email (sections side by side)", async () => {
    expect(await verifyMarkupLevel2(buildTemplateDocument(SECTION_TEMPLATES))).toEqual([]);
  }, 60_000);
});
