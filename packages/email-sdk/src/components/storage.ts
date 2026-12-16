import { ROOT_BLOCK_ID, type BlockId } from "../schema/ids";
import type { EmailDocument } from "../store/document";
import { hashIdSuffix } from "./schema";

/*
  Component data at the storage boundary.

  A component definition nests a whole section subtree (and its rich text)
  inside the root block, and an instance nests per-child overrides inside
  its section. Convex refuses a stored value nested more than 16 levels
  deep, and those shapes would sit right at that limit (a definition's
  linked text measured 15). So every place that STORES a block, a document
  snapshot or an operation row (convex/model) encodes the component
  payloads as JSON strings with encodeComponentPayloads and decodes them on
  read with decodeComponentPayloads. In memory, and everywhere in the SDK,
  they stay ordinary objects. Values without component data pass through
  as the very same object.

  Encoded:
  - root properties.components: each definition becomes a string;
  - an instance's (or a placeInstance operation's) overrides;
  - a defineComponent operation's component.
*/

export const COMPONENT_PAYLOAD_PREFIX = "flock-json:";

/*
  The deepest a component definition (or one instance's overrides) may nest
  in memory. A definition holding linked text measures 12; anything deeper
  is refused by the component operations with a message that says so, so a
  deeper shape can never reach storage at all.
*/
export const MAX_COMPONENT_PAYLOAD_DEPTH = 12;

/*
  Nesting depth of a JSON value: a primitive is 0, an object or array is one
  more than its deepest member.
*/
export function getNestingDepth(value: unknown): number {
  if (typeof value !== "object" || value === null) return 0;
  const members = Array.isArray(value) ? value : Object.values(value);
  let deepest = 0;
  for (const member of members) deepest = Math.max(deepest, getNestingDepth(member));
  return 1 + deepest;
}

/*
  The refusal for component data nested deeper than storage can hold, or
  null when it fits. Every component operation that writes a definition or
  overrides runs it, so a too-deep shape is refused with this message
  instead of failing to save.
*/
export function getComponentDepthError({ value, what }: { value: unknown; what: string }): string | null {
  const depth = getNestingDepth(value);
  if (depth <= MAX_COMPONENT_PAYLOAD_DEPTH) return null;
  return `${what} is nested ${depth} levels deep and could not be saved; the most a component can hold is ${MAX_COMPONENT_PAYLOAD_DEPTH}. Keep it as ordinary blocks, or make its content flatter.`;
}

function encodePayload(value: unknown): unknown {
  return typeof value === "object" && value !== null ? `${COMPONENT_PAYLOAD_PREFIX}${JSON.stringify(value)}` : value;
}

function decodePayload(value: unknown): unknown {
  return typeof value === "string" && value.startsWith(COMPONENT_PAYLOAD_PREFIX)
    ? JSON.parse(value.slice(COMPONENT_PAYLOAD_PREFIX.length))
    : value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mapBlockProperties(
  properties: Record<string, unknown>,
  map: (value: unknown) => unknown,
): Record<string, unknown> {
  let next = properties;
  const components = properties.components;
  if (isRecord(components)) {
    next = {
      ...next,
      components: Object.fromEntries(Object.entries(components).map(([id, definition]) => [id, map(definition)])),
    };
  }
  const instance = properties.instance;
  if (isRecord(instance) && "overrides" in instance) {
    next = { ...next, instance: { ...instance, overrides: map(instance.overrides) } };
  }
  return next;
}

/*
  One block's properties as stored, or as read back.
*/
export function encodeBlockProperties(properties: Record<string, unknown>): Record<string, unknown> {
  return mapBlockProperties(properties, encodePayload);
}

export function decodeBlockProperties(properties: Record<string, unknown>): Record<string, unknown> {
  return mapBlockProperties(properties, decodePayload);
}

function mapBlock(block: unknown, map: (value: unknown) => unknown): unknown {
  if (!isRecord(block) || !isRecord(block.properties)) return block;
  const properties = mapBlockProperties(block.properties, map);
  return properties === block.properties ? block : { ...block, properties };
}

function mapDocument(document: Record<string, unknown>, map: (value: unknown) => unknown): Record<string, unknown> {
  let next = document;
  for (const [id, block] of Object.entries(document)) {
    const mapped = mapBlock(block, map);
    if (mapped !== block) next = { ...next, [id]: mapped };
  }
  return next;
}

export function encodeStoredDocument<Document extends Record<string, unknown>>(document: Document): Document {
  return mapDocument(document, encodePayload) as Document;
}

export function decodeStoredDocument<Document extends Record<string, unknown>>(document: Document): Document {
  return mapDocument(document, decodePayload) as Document;
}

function mapOperation(operation: unknown, map: (value: unknown) => unknown): unknown {
  if (!isRecord(operation)) return operation;
  switch (operation.name) {
    case "defineComponent":
      return { ...operation, component: map(operation.component) };
    case "placeInstance":
      return "overrides" in operation ? { ...operation, overrides: map(operation.overrides) } : operation;
    case "replaceSection":
    case "restoreBlocks":
    case "addBlock":
    case "addSection": {
      let next = operation;
      for (const key of ["section", "block"]) {
        if (key in next) next = { ...next, [key]: mapBlock(next[key], map) };
      }
      for (const key of ["children", "blocks"]) {
        if (Array.isArray(next[key])) next = { ...next, [key]: (next[key] as unknown[]).map((block) => mapBlock(block, map)) };
      }
      return next;
    }
    default:
      return operation;
  }
}

export function encodeStoredOperation<Operation>(operation: Operation): Operation {
  return mapOperation(operation, encodePayload) as Operation;
}

export function decodeStoredOperation<Operation>(operation: Operation): Operation {
  return mapOperation(operation, decodePayload) as Operation;
}

/*
  Every image address a block holds inside component data: a definition's
  image src and section background images, and an instance's overridden
  ones. The asset delete check counts these as in use (they are invisible
  to the per-row src index). Empty for every other block.
*/
export function getComponentImageUrls(block: { properties: Record<string, unknown> }): string[] {
  const properties = decodeBlockProperties(block.properties);
  const urls = new Set<string>();
  function collect(candidate: Record<string, unknown> | undefined) {
    for (const key of ["src", "backgroundImageUrl"]) {
      const value = candidate?.[key];
      if (typeof value === "string" && value.length > 0) urls.add(value);
    }
  }
  if (isRecord(properties.components)) {
    for (const definition of Object.values(properties.components)) {
      if (!isRecord(definition) || !isRecord(definition.blocks)) continue;
      for (const child of Object.values(definition.blocks)) {
        if (isRecord(child) && isRecord(child.properties)) collect(child.properties);
      }
    }
  }
  const instance = properties.instance;
  if (isRecord(instance) && isRecord(instance.overrides)) {
    for (const override of Object.values(instance.overrides)) {
      if (isRecord(override)) collect(override);
    }
  }
  return [...urls];
}

/*
  Comment anchors on blocks inside an instance. An expanded child's id is
  derived from its instance id and the component's stable child id, and a
  detach keeps that id, so the anchor is stored as "<instance>/<child>" and
  resolved against whichever document is showing: the expansion while it is
  an instance, the ordinary blocks after a detach.
*/
export const INSTANCE_ANCHOR_SEPARATOR = "/";

export function isInstanceAnchor(anchorBlockId: string): boolean {
  return anchorBlockId.includes(INSTANCE_ANCHOR_SEPARATOR);
}

function isDescendantOf({ document, id, ancestorId }: { document: EmailDocument; id: BlockId; ancestorId: BlockId }): boolean {
  let current: BlockId | null | undefined = document[id]?.parentId;
  while (current !== null && current !== undefined && current !== ROOT_BLOCK_ID) {
    if (current === ancestorId) return true;
    current = document[current]?.parentId;
  }
  return false;
}

/*
  The block id a comment anchor points at in `document` (an ordinary or
  expanded document), or null when that block is gone.
*/
export function resolveCommentAnchorBlockId({
  document,
  anchorBlockId,
}: {
  document: EmailDocument;
  anchorBlockId: string;
}): BlockId | null {
  if (!isInstanceAnchor(anchorBlockId)) return document[anchorBlockId] === undefined ? null : anchorBlockId;
  const [instanceId, childId] = anchorBlockId.split(INSTANCE_ANCHOR_SEPARATOR) as [BlockId, BlockId];
  const prefix = childId.slice(0, childId.indexOf("_"));
  const seed = `${instanceId}/${childId}`;
  for (let salt = 0; salt < 16; salt += 1) {
    const candidate = `${prefix}_${hashIdSuffix(salt === 0 ? seed : `${seed}#${salt}`)}`;
    if (document[candidate] !== undefined && isDescendantOf({ document, id: candidate, ancestorId: instanceId })) {
      return candidate;
    }
  }
  return null;
}

