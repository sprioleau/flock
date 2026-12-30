import { blockSchema, globalStylesSchema, textMarkSchema } from "@flock/email-sdk";
import type { z } from "zod";

/*
  What kind of value each property holds, read ONCE from the SDK's own Zod
  schemas. Markup attributes are strings on the wire; this map is how the
  parser turns `width=560` back into the number 560 and `isUnderlined=true`
  into a boolean without guessing from the text. A string property whose
  value happens to look like a number ("2024") stays a string.

  Read from the schemas rather than listed here so a property added to the
  SDK is understood by the markup layer with no second edit.
*/

export type PropertyValueKind = "number" | "boolean" | "string" | "object";

type PropertyKindsByName = ReadonlyMap<string, PropertyValueKind>;

interface ZodNodeLike {
  def: { type: string; innerType?: unknown; options?: unknown[] };
  shape?: Record<string, unknown>;
  options?: unknown[];
}

function unwrapOptional(schema: unknown): ZodNodeLike {
  let current = schema as ZodNodeLike;
  while (current.def.type === "optional" || current.def.type === "default" || current.def.type === "nullable") {
    current = current.def.innerType as ZodNodeLike;
  }
  return current;
}

function toValueKind(schema: unknown): PropertyValueKind {
  const node = unwrapOptional(schema);
  switch (node.def.type) {
    case "number":
    case "int":
      return "number";
    case "boolean":
      return "boolean";
    case "literal": {
      /*
        A literal holds its own kind: a font weight of 700 is a number.
      */
      const values = (node.def as { values?: unknown[] }).values ?? [];
      if (values.length > 0 && values.every((value) => typeof value === "number")) return "number";
      if (values.length > 0 && values.every((value) => typeof value === "boolean")) return "boolean";
      return "string";
    }
    case "string":
    case "enum":
    case "pipe":
      return "string";
    case "union": {
      const options = node.def.options ?? [];
      const kinds = new Set(options.map(toValueKind));
      /*
        A number or a keyword (a column's width: 140 or "fit") reads as a
        number: parseAttributeValue keeps any text that is not a number as
        written, so the keyword survives.
      */
      const isNumberOrKeyword =
        kinds.has("number") &&
        options.every((option) => {
          const type = unwrapOptional(option).def.type;
          return type === "number" || type === "int" || type === "literal" || type === "enum";
        });
      if (isNumberOrKeyword) return "number";
      return kinds.size === 1 ? [...kinds][0]! : "string";
    }
    default:
      return "object";
  }
}

function readObjectShape(schema: unknown): Record<string, unknown> {
  const node = unwrapOptional(schema);
  return node.shape ?? {};
}

function buildKindsMap(shape: Record<string, unknown>): PropertyKindsByName {
  return new Map(Object.entries(shape).map(([name, fieldSchema]) => [name, toValueKind(fieldSchema)]));
}

const blockOptions = (blockSchema as unknown as { options: unknown[] }).options;

/*
  Block type → property name → value kind.
*/
export const PROPERTY_KINDS_BY_BLOCK_TYPE: ReadonlyMap<string, PropertyKindsByName> = new Map(
  blockOptions.map((option) => {
    const blockShape = readObjectShape(option);
    const typeSchema = unwrapOptional(blockShape.type) as unknown as { def: { values?: unknown[] } };
    const blockType = String(typeSchema.def.values?.[0]);
    return [blockType, buildKindsMap(readObjectShape(blockShape.properties))];
  }),
);

export const GLOBAL_STYLE_KINDS: PropertyKindsByName = buildKindsMap(readObjectShape(globalStylesSchema));

const markOptions = (textMarkSchema as unknown as { options: unknown[] }).options;

/*
  Mark type → attr name → value kind (textStyle's fontSize is a number).
*/
export const MARK_ATTR_KINDS: ReadonlyMap<string, PropertyKindsByName> = new Map(
  markOptions.map((option) => {
    const markShape = readObjectShape(option);
    const typeSchema = unwrapOptional(markShape.type) as unknown as { def: { values?: unknown[] } };
    const markType = String(typeSchema.def.values?.[0]);
    const attrsShape = markShape.attrs === undefined ? {} : readObjectShape(markShape.attrs);
    return [markType, buildKindsMap(attrsShape)];
  }),
);

/*
  Turn one attribute's text back into a typed value. Unknown names and
  unparsable numbers fall through as strings: the SDK's Zod schema then
  rejects them with a message that names the field, which is the error the
  model needs to see.
*/
export function parseAttributeValue({
  rawValue,
  kind,
}: {
  rawValue: string;
  kind: PropertyValueKind | undefined;
}): unknown {
  if (kind === "number") {
    const trimmed = rawValue.trim().replace(/px$/i, "");
    const parsed = Number(trimmed);
    return trimmed !== "" && Number.isFinite(parsed) ? parsed : rawValue;
  }
  if (kind === "boolean") {
    if (rawValue === "true" || rawValue === "") return true;
    if (rawValue === "false") return false;
    return rawValue;
  }
  if (kind === "object") {
    try {
      return JSON.parse(rawValue);
    } catch {
      return rawValue;
    }
  }
  return rawValue;
}

export type ZodSchemaLike = z.ZodType;
