import { blockSchema, globalStylesSchema } from "@flock/email-sdk";

/*
  The model's reference for every property of every block type: one line
  per type, each property once, with its allowed values. Generated from the
  SDK's Zod schemas at module load, so it can never drift from what the
  validator accepts, and byte-identical on every request (it sits in the
  cached prompt prefix).

  It replaces the four copies of the block-property union the JSON tools
  used to carry in their schemas.
*/

interface ZodNodeLike {
  def: {
    type: string;
    innerType?: unknown;
    options?: unknown[];
    entries?: Record<string, unknown>;
    values?: unknown[];
    checks?: { _zod?: { def?: { check?: string; value?: number } } }[];
  };
  shape?: Record<string, unknown>;
  isOptional?: () => boolean;
}

function unwrap(schema: unknown): { node: ZodNodeLike; isOptional: boolean } {
  let node = schema as ZodNodeLike;
  let isOptional = false;
  while (node.def.type === "optional" || node.def.type === "default") {
    isOptional = true;
    node = node.def.innerType as ZodNodeLike;
  }
  return { node, isOptional };
}

function describeValue(node: ZodNodeLike): string {
  switch (node.def.type) {
    case "enum":
      return Object.values(node.def.entries ?? {}).join("|");
    case "literal":
      return (node.def.values ?? []).join("|");
    case "boolean":
      return "bool";
    case "number": {
      const bounds = (node.def.checks ?? []).map((check) => check._zod?.def);
      const minimum = bounds.find((bound) => bound?.check === "greater_than")?.value;
      const maximum = bounds.find((bound) => bound?.check === "less_than")?.value;
      if (minimum !== undefined && maximum !== undefined) return `${minimum}-${maximum}`;
      return "px";
    }
    case "union":
      return (node.def.options ?? []).map((option) => describeValue(unwrap(option).node)).join("|");
    default:
      return "";
  }
}

const PADDING_NAMES = ["paddingTop", "paddingBottom", "paddingLeft", "paddingRight"];
const BACKGROUND_IMAGE_NAMES = ["backgroundImageUrl", "backgroundSize", "backgroundPosition", "backgroundRepeat"];

/*
  Values that only restate the name (a color is a color) are left off.
*/
function describeProperty({ name, schema }: { name: string; schema: unknown }): string {
  const { node, isOptional } = unwrap(schema);
  const valueText = /Color$|color$|Url$|href$|src$|alt$|FontFamily$|fontFamily$|label$|code$|text$/.test(name)
    ? ""
    : describeValue(node);
  return `${name}${isOptional ? "" : "*"}${valueText === "" ? "" : `:${valueText}`}`;
}

function describeShape(shape: Record<string, unknown>): string {
  const names = Object.keys(shape);
  const hasPadding = PADDING_NAMES.every((name) => names.includes(name));
  const hasBackgroundImage = BACKGROUND_IMAGE_NAMES.every((name) => names.includes(name));
  const parts = names
    .filter((name) => !(hasPadding && PADDING_NAMES.includes(name)))
    .filter((name) => !(hasBackgroundImage && BACKGROUND_IMAGE_NAMES.includes(name)))
    .map((name) => describeProperty({ name, schema: shape[name] }));
  if (hasBackgroundImage) parts.push("bgimg");
  if (hasPadding) parts.push("pad");
  return parts.join(" ");
}

const INNER_TEXT_NOTE: Readonly<Record<string, string>> = {
  text: " (rich text inside)",
  button: " (label inside)",
  link: " (text inside)",
  code: " (code inside)",
};

function buildPropertySheet(): string {
  const blockOptions = (blockSchema as unknown as { options: unknown[] }).options;
  const lines = blockOptions.flatMap((option) => {
    const blockShape = unwrap(option).node.shape ?? {};
    const blockType = String(unwrap(blockShape.type).node.def.values?.[0]);
    if (blockType === "root") return [];
    const propertiesShape = { ...(unwrap(blockShape.properties).node.shape ?? {}) };
    if (blockType === "text") delete propertiesShape.text;
    if (blockType === "button") delete propertiesShape.label;
    if (blockType === "link") delete propertiesShape.text;
    if (blockType === "code") delete propertiesShape.code;
    return [`${blockType}${INNER_TEXT_NOTE[blockType] ?? ""}: ${describeShape(propertiesShape)}`];
  });
  const globalsShape = unwrap(globalStylesSchema).node.shape ?? {};
  return [
    "* = required. pad = paddingTop paddingBottom paddingLeft paddingRight (px). bgimg = backgroundImageUrl backgroundSize:auto|cover|contain backgroundPosition:center|top|bottom|left|right|\"top left\"… backgroundRepeat:no-repeat|repeat|repeat-x|repeat-y. Colors are hex.",
    `email (globals, set with theme): ${describeShape(globalsShape)}`,
    ...lines,
  ].join("\n");
}

export const PROPERTY_SHEET: string = buildPropertySheet();
