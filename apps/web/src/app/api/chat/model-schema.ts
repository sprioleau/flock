import { jsonSchema, type JSONSchema7, type Schema } from "ai";
import { z } from "zod";
import { normalizeToolInput } from "./tool-input-normalizer";

/*
  Gemini-compatible model-facing schemas.

  The Gemini API's function-declaration format requires `enum` entries to be
  STRINGS; numeric literal unions in our op schemas (e.g. heading `level:
  1 | 2 | 3` in the rich-text doc) convert to numeric `const`/`enum` JSON
  Schema nodes, which Gemini rejects with
  "Invalid value at ... any_of[i].enum[0] (TYPE_STRING)".

  Fix at the glue layer (this module — packages/email-sdk stays
  provider-agnostic): convert the Zod schema to JSON Schema ourselves, rewrite
  numeric `const`/`enum` nodes into `type` + `minimum`/`maximum` (+ an
  "Allowed values" description), and hand the AI SDK a `jsonSchema()` whose
  `validate` still runs the ORIGINAL Zod schema — so the validation gate is
  untouched; only the model-facing declaration changes.
*/

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function appendAllowedValuesDescription(node: Record<string, unknown>, values: number[]): void {
  const allowedValuesText = `Allowed values: ${values.join(", ")}.`;
  node.description =
    typeof node.description === "string" && node.description.length > 0
      ? `${node.description} ${allowedValuesText}`
      : allowedValuesText;
}

function rewriteNumericLiterals(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(rewriteNumericLiterals);
  }
  if (!isJsonObject(node)) {
    return node;
  }
  const rewritten: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    rewritten[key] = rewriteNumericLiterals(value);
  }

  if (typeof rewritten.const === "number") {
    const constValue = rewritten.const;
    delete rewritten.const;
    rewritten.type ??= Number.isInteger(constValue) ? "integer" : "number";
    rewritten.minimum = constValue;
    rewritten.maximum = constValue;
    appendAllowedValuesDescription(rewritten, [constValue]);
  }

  if (Array.isArray(rewritten.enum) && rewritten.enum.every((v) => typeof v === "number")) {
    const enumValues = rewritten.enum as number[];
    delete rewritten.enum;
    rewritten.type ??= enumValues.every(Number.isInteger) ? "integer" : "number";
    rewritten.minimum = Math.min(...enumValues);
    rewritten.maximum = Math.max(...enumValues);
    appendAllowedValuesDescription(rewritten, enumValues);
  }

  return rewritten;
}

/*
  Known Gemini tool-call mangle (observed live on deep nested inputs like
  addSection's children): the model emits `function_call.args` as ONE
  JSON-ESCAPED STRING of the whole argument object instead of a typed object.
  The SDK's JSON parse of the raw call then yields a string, Zod rejects it
  ("expected object, received string"), and a repair round is spent — or
  worse, wasted — on a call whose content was actually valid. Unwrap it here,
  BEFORE validation: parse the string (twice if needed — double-encoding has
  been seen) and validate the result instead. Anything that doesn't parse to
  an object falls through to normal Zod rejection.
*/
export function unwrapStringifiedToolInput(value: unknown): unknown {
  let current: unknown = value;
  for (let unwrapAttempt = 0; unwrapAttempt < 2 && typeof current === "string"; unwrapAttempt++) {
    try {
      current = JSON.parse(current);
    } catch {
      return value;
    }
  }
  return isJsonObject(current) ? current : value;
}

/*
  ---------------------------------------------------------------------------
  Flattened declarations for union-heavy tools
  ---------------------------------------------------------------------------

  Gemini returns a bare `400 INVALID_ARGUMENT` ("Request contains an invalid
  argument.") while GENERATING a function call when one declaration is a large
  nested union. Measured 2026-12-08 on gemini-3.5-flash-lite with a captured
  failing request: scaffoldSection's declaration (a union of 18 catalog
  template branches plus the saved-section branch: about 44K characters, 20
  nested anyOf, depth 11) failed 6 of 6 times. Forcing any other tool passed,
  and function calling NONE passed. The same request with only that one
  declaration flattened (below) passed 6 of 6. Whether it fails depends on the
  conversation content, which is why it looked random: ordinary headline
  edits after a getBlockDetails call hit it.

  The flat declaration keeps every piece of information the model needs:
  templateId is one string, and each template's param fields are listed in
  the params description in a compact form. Validation is unchanged: the
  original Zod union still checks every call, and its errors name the valid
  fields when the model gets one wrong.
*/
const FLATTENED_UNION_TOOL_NAMES: ReadonlySet<string> = new Set(["scaffoldSection"]);

function summarizeJsonSchemaShape(node: unknown): string {
  if (!isJsonObject(node)) return "any";
  if (node.type === "object" && isJsonObject(node.properties)) {
    const required = Array.isArray(node.required) ? node.required : [];
    const fields = Object.entries(node.properties).map(([key, value]) => {
      const optionalMark = required.includes(key) ? "" : "?";
      const isNested = isJsonObject(value) && (value.type === "object" || value.type === "array");
      return `${key}${optionalMark}${isNested ? `: ${summarizeJsonSchemaShape(value)}` : ""}`;
    });
    return `{${fields.join(", ")}}`;
  }
  if (node.type === "array") return `[${summarizeJsonSchemaShape(node.items)}]`;
  return typeof node.type === "string" ? node.type : "any";
}

function collectObjectBranches(node: unknown): Record<string, unknown>[] {
  if (!isJsonObject(node)) return [];
  const unionMembers = [node.anyOf, node.oneOf].flatMap((members) =>
    Array.isArray(members) ? members : [],
  );
  if (unionMembers.length > 0) return unionMembers.flatMap(collectObjectBranches);
  return node.type === "object" && isJsonObject(node.properties) ? [node] : [];
}

/*
  scaffoldSection's union → one object: name, templateId, position and a
  params object whose description lists each template's fields. Exported for
  its tests.
*/
export function flattenTemplateUnionSchema(rawJsonSchema: unknown): JSONSchema7 {
  const branches = collectObjectBranches(rawJsonSchema);
  /*
    Templates whose params share one shape share one line ("- hero |
    hero-split: {...}"), so a sibling layout costs its id and nothing more.
  */
  const templateIdsBySummary = new Map<string, string[]>();
  let positionSchema: unknown;
  let nameSchema: unknown;
  let templateIdDescriptions: string[] = [];
  for (const branch of branches) {
    const properties = branch.properties as Record<string, unknown>;
    positionSchema ??= properties.position;
    nameSchema ??= properties.name;
    const templateId = properties.templateId;
    /*
      z.toJSONSchema writes a single-value literal as `const`; the provider
      later rewrites it as a one-entry `enum`. Accept both.
    */
    const templateIds = !isJsonObject(templateId)
      ? []
      : Array.isArray(templateId.enum)
        ? templateId.enum
        : templateId.const === undefined
          ? []
          : [templateId.const];
    if (templateIds.length === 0) {
      if (isJsonObject(templateId) && typeof templateId.description === "string") {
        templateIdDescriptions = [...templateIdDescriptions, templateId.description];
      }
      continue;
    }
    const paramsSummary =
      properties.params === undefined ? "no params" : summarizeJsonSchemaShape(properties.params);
    templateIdsBySummary.set(paramsSummary, [
      ...(templateIdsBySummary.get(paramsSummary) ?? []),
      ...templateIds.map(String),
    ]);
  }
  const catalogLines = [...templateIdsBySummary].map(
    ([paramsSummary, templateIds]) => `- ${templateIds.join(" | ")}: ${paramsSummary}`,
  );
  const rootDescription =
    isJsonObject(rawJsonSchema) && typeof rawJsonSchema.description === "string"
      ? rawJsonSchema.description
      : undefined;
  return {
    type: "object",
    ...(rootDescription === undefined ? {} : { description: rootDescription }),
    required: ["templateId"],
    properties: {
      ...(nameSchema === undefined ? {} : { name: nameSchema as JSONSchema7 }),
      templateId: {
        type: "string",
        description: [
          "A section catalog templateId (see the Section catalog listing).",
          ...templateIdDescriptions,
        ].join(" Or: "),
      },
      ...(positionSchema === undefined ? {} : { position: positionSchema as JSONSchema7 }),
      params: {
        type: "object",
        description: `Template content. Pass only what the user specified; the rest has defaults. Saved sections take none. Fields by templateId ("?" = optional):\n${catalogLines.join("\n")}`,
      },
    },
  };
}

/*
  Build the model-facing input schema for one tool: Gemini-compatible JSON
  Schema declaration, original Zod schema for validation (with the
  stringified-args unwrap above, then the near-miss tool-input normalization
  of ./tool-input-normalizer, applied first). Both are deterministic
  pre-validation coercions for known model quirks; the Zod schema stays the
  authority, and anything neither coercion can close fails exactly as before.
*/
export function toModelInputSchema(
  zodInputSchema: z.ZodType,
  { toolName }: { toolName?: string } = {},
): Schema<unknown> {
  const rawJsonSchema = z.toJSONSchema(zodInputSchema, {
    io: "input",
    unrepresentable: "any",
  });
  /*
    The "$schema" dialect URL is for validators, not the model: Gemini's
    provider drops it before sending, and any other provider would only pay
    tokens for it. Every parameter and constraint is kept.
  */
  const declaredJsonSchema = { ...rawJsonSchema };
  delete declaredJsonSchema.$schema;
  const numericSafeJsonSchema = rewriteNumericLiterals(declaredJsonSchema);
  const compatibleJsonSchema =
    toolName !== undefined && FLATTENED_UNION_TOOL_NAMES.has(toolName)
      ? flattenTemplateUnionSchema(numericSafeJsonSchema)
      : (numericSafeJsonSchema as JSONSchema7);

  return jsonSchema(compatibleJsonSchema, {
    validate: (value) => {
      const parsed = zodInputSchema.safeParse(
        normalizeToolInput(zodInputSchema, unwrapStringifiedToolInput(value)),
      );
      return parsed.success
        ? { success: true, value: parsed.data }
        : { success: false, error: parsed.error };
    },
  });
}
