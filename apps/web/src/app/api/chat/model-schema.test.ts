import {
  addSectionOperationSchema,
  scaffoldSectionInputSchema,
  SECTION_TEMPLATE_IDS,
} from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { toModelInputSchema, unwrapStringifiedToolInput } from "./model-schema";

/*
  Regression for the live Gemini tool-call mangle (owner repro, complex
  multi-section prompt): `function_call.args` arrived as ONE JSON-escaped
  string of the whole argument object (name included), Zod rejected the
  string, and the repair spiral ended in a terminal turn failure. The unwrap
  makes such calls validate directly — no repair round needed.
*/

const addSectionish = z.object({
  name: z.literal("addSection"),
  index: z.number(),
  section: z.object({ id: z.string() }),
  children: z.array(z.object({ id: z.string() })),
});

const VALID_INPUT = {
  name: "addSection",
  index: 0,
  section: { id: "sec_ab12" },
  children: [{ id: "txt_cd34" }],
};

describe("unwrapStringifiedToolInput", () => {
  it("passes plain objects through untouched", () => {
    expect(unwrapStringifiedToolInput(VALID_INPUT)).toBe(VALID_INPUT);
  });

  it("unwraps a stringified argument envelope (the observed mangle)", () => {
    expect(unwrapStringifiedToolInput(JSON.stringify(VALID_INPUT))).toEqual(VALID_INPUT);
  });

  it("unwraps double-encoded strings", () => {
    expect(unwrapStringifiedToolInput(JSON.stringify(JSON.stringify(VALID_INPUT)))).toEqual(
      VALID_INPUT,
    );
  });

  it("returns the original value when the string is not JSON", () => {
    expect(unwrapStringifiedToolInput("not json at all")).toBe("not json at all");
  });

  it("returns the original value when parsing yields a non-object", () => {
    expect(unwrapStringifiedToolInput("42")).toBe("42");
  });
});

describe("toModelInputSchema validate", () => {
  const schema = toModelInputSchema(addSectionish);
  const validate = schema.validate!;

  it("accepts a proper object", async () => {
    const result = await validate(VALID_INPUT);
    expect(result.success).toBe(true);
  });

  it("accepts the stringified-envelope mangle and yields the parsed object", async () => {
    const result = await validate(JSON.stringify(VALID_INPUT));
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.value).toEqual(VALID_INPUT);
    }
  });

  it("still rejects genuinely invalid input", async () => {
    const result = await validate({ name: "addSection" });
    expect(result.success).toBe(false);
  });
});

/*
  The second deterministic pre-validation coercion at this seam (see
  tool-input-normalizer.ts): the live conformance miss where the model sent a
  text block's rich-text doc at the block's top level, with no childrenIds, no
  properties, and no operation `name`.
*/
describe("toModelInputSchema validate — tool-input normalization", () => {
  const validate = toModelInputSchema(addSectionOperationSchema).validate!;

  const textDoc = {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "Hello there" }] }],
  };
  const productionFailure = {
    index: 1,
    section: {
      id: "sec_h101",
      type: "section",
      parentId: "root",
      childrenIds: ["txt_h101"],
      properties: {},
    },
    children: [{ type: "text", text: textDoc, id: "txt_h101", parentId: "sec_h101" }],
  };

  it("accepts the observed near-miss block and yields the conforming operation", async () => {
    const result = await validate(productionFailure);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.value).toEqual({
      name: "addSection",
      index: 1,
      section: productionFailure.section,
      children: [
        {
          id: "txt_h101",
          type: "text",
          parentId: "sec_h101",
          childrenIds: [],
          properties: { text: textDoc },
        },
      ],
    });
  });

  /*
    The mock model's "schema-invalid tool call" probe (mock-model.ts) sends an
    addSection whose `name` is present but WRONG ("section") and whose section
    is a container missing childrenIds. Both are repairs this module refuses on
    purpose, so that probe must keep failing exactly as it does today — the
    observability path that reads its Zod issues is not disturbed.
  */
  it("leaves the mock model's schema-invalid probe payload rejected", async () => {
    const result = await validate({
      name: "section",
      section: { id: "sec_probe", type: "section", parentId: "root" },
      index: 0,
      children: [
        {
          id: "txt_probe",
          type: "text",
          parentId: "sec_probe",
          text: { type: "text", text: "Hello" },
        },
      ],
    });
    expect(result.success).toBe(false);
  });

  it("still rejects a near-miss no mechanical repair can close", async () => {
    const result = await validate({
      index: 0,
      section: {
        id: "sec_h101",
        type: "section",
        parentId: "root",
        childrenIds: ["btn_h101"],
        properties: {},
      },
      /*
        A button with no href: the destination is content the model never
        sent, and inventing one is not repair.
      */
      children: [{ id: "btn_h101", type: "button", parentId: "sec_h101", label: "Buy now" }],
    });
    expect(result.success).toBe(false);
  });
});

describe("toModelInputSchema — scaffoldSection's flattened declaration", () => {
  const schema = toModelInputSchema(scaffoldSectionInputSchema, { toolName: "scaffoldSection" });
  const declaration = schema.jsonSchema as {
    properties: Record<string, { description?: string; anyOf?: unknown }>;
  };

  it("declares one flat object instead of the template union Gemini fails on", () => {
    /*
      The nested union made Gemini return 400 INVALID_ARGUMENT while
      generating calls (see model-schema.ts). The flat form stays small and
      has no union at its root.
    */
    expect(JSON.stringify(declaration).length).toBeLessThan(8_000);
    expect(declaration).not.toHaveProperty("anyOf");
    expect(Object.keys(declaration.properties).sort()).toEqual(
      ["name", "params", "position", "templateId"].sort(),
    );
  });

  it("still tells the model every template's param fields", () => {
    const paramsDescription = declaration.properties.params?.description ?? "";
    const listedIds = paramsDescription
      .split("\n")
      .flatMap((line) => /^- ([^:]+): /.exec(line)?.[1]?.split(" | ") ?? []);
    expect([...listedIds].sort()).toEqual([...SECTION_TEMPLATE_IDS].sort());
    expect(paramsDescription).toMatch(/- header \| header-centered: \{brandName\?, navLinks\?: \[\{label, href\}\]\}/);
  });

  it("lists templates that share a param shape on one line", () => {
    const paramsDescription = declaration.properties.params?.description ?? "";
    const lineFor = (templateId: string) =>
      paramsDescription.split("\n").find((line) => line.slice(2).split(":")[0]!.split(" | ").includes(templateId));
    expect(lineFor("hero-arch")).toBe(lineFor("hero-overlay"));
    expect(lineFor("testimonial")).toBe(lineFor("quote-band"));
    expect(lineFor("hero")).not.toBe(lineFor("cta"));
  });

  it("keeps the saved-section option in the templateId description", () => {
    expect(declaration.properties.templateId?.description).toContain("saved:<id>");
  });

  it("still validates calls against the full template union", async () => {
    const valid = await schema.validate?.({
      name: "scaffoldSection",
      templateId: "hero",
      params: { headline: "Spring is here" },
    });
    expect(valid?.success).toBe(true);
    const invented = await schema.validate?.({
      name: "scaffoldSection",
      templateId: "hero",
      params: { subheadline: "nope" },
    });
    expect(invented?.success).toBe(false);
  });

  it("leaves other tools' declarations untouched", () => {
    const plain = toModelInputSchema(scaffoldSectionInputSchema);
    expect(plain.jsonSchema).toHaveProperty("anyOf");
  });
});

describe("toModelInputSchema — declaration text", () => {
  /*
    The JSON Schema dialect URL is metadata for validators, not for the
    model (Gemini's provider drops it before sending), so declarations do not
    spend tokens on it. Every parameter and constraint stays.
  */
  it("declares no $schema dialect URL and keeps the parameters", () => {
    const declared = toModelInputSchema(
      z.object({ sectionId: z.string().regex(/^sec_[a-z0-9]{4}$/).describe("The section."), depth: z.number().int().max(120).optional() }),
    ).jsonSchema as Record<string, unknown>;
    expect(declared).not.toHaveProperty("$schema");
    expect(declared).toMatchObject({
      type: "object",
      required: ["sectionId"],
      properties: {
        sectionId: { type: "string", pattern: "^sec_[a-z0-9]{4}$", description: "The section." },
        depth: { type: "integer", maximum: 120 },
      },
    });
  });
});
