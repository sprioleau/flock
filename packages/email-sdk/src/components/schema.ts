import { z } from "zod";
import { blockSchema, rootBlockSchema, type Block, type RootBlock } from "../schema/blocks";
import { globalStylesSchema } from "../schema/globals";
import {
  BLOCK_ID_SUFFIX_LENGTH,
  ROOT_BLOCK_ID,
  blockIdSchema,
  rootBlockIdSchema,
  sectionBlockIdSchema,
  type BlockId,
  type BlockType,
  type RandomFn,
} from "../schema/ids";
import type { EmailDocument } from "../store/document";

/*
  Component instances (behind FLOCK_COMPONENT_INSTANCES; see
  docs: ladder 07 design note).

  A document can define a base component (a section subtree) once and place
  instances of it that carry only per-instance overrides. Everything is
  stored INSIDE the document, so persistence needs no new table or field:

  - root.properties.components: { [cmp_xxxx]: { name, rootId, blocks } }.
    `blocks` is a closed flat subtree whose root (`rootId`) is a section.
    Its ids are the component's stable child ids, a namespace of their own
    that never collides with the document's ids.
  - an instance is a section with no children whose only property is
    `instance: { componentId, overrides }`; overrides are keyed by stable
    child id, then by property name.

  The ordinary block schemas (and so every tool declaration built from
  them) are untouched: the two stored shapes are accepted only where a
  whole document or an applied block is validated (storedBlockSchema).
*/

export const COMPONENT_ID_PREFIX = "cmp";

export const componentIdSchema = z
  .string()
  .regex(new RegExp(`^${COMPONENT_ID_PREFIX}_[a-z0-9]{${BLOCK_ID_SUFFIX_LENGTH}}$`))
  .describe('A component id: "cmp_" followed by 4 lowercase alphanumeric characters, e.g. "cmp_card".');

export type ComponentId = string;

/*
  The properties an instance may override, per block type. Content (words,
  images, links) and a few colors: enough to make repeated cards differ,
  while layout and spacing stay owned by the base.
*/
export const COMPONENT_OVERRIDABLE_PROPERTIES: Readonly<Partial<Record<BlockType, readonly string[]>>> = {
  section: ["innerBackgroundColor", "outerBackgroundColor", "surface", "backgroundImageUrl"],
  text: ["text", "textColor"],
  image: ["src", "alt", "href", "focalPoint"],
  button: ["label", "href", "backgroundColor", "textColor"],
  link: ["text", "href"],
};

export const instanceOverridesSchema = z
  .record(blockIdSchema, z.record(z.string(), z.unknown()))
  .describe("Per-instance overrides keyed by the component's stable child id, then by property name.");

export type InstanceOverrides = Record<BlockId, Record<string, unknown>>;

export const componentInstanceSchema = z
  .strictObject({
    componentId: componentIdSchema,
    overrides: instanceOverridesSchema,
  })
  .describe("Which component this section is an instance of, and what it overrides.");

export type ComponentInstance = z.infer<typeof componentInstanceSchema>;

export const instanceSectionBlockSchema = z
  .strictObject({
    id: sectionBlockIdSchema,
    type: z.literal("section"),
    parentId: rootBlockIdSchema,
    childrenIds: z
      .array(blockIdSchema)
      .max(0, "An instance section cannot hold blocks of its own; detach it first or change the component."),
    properties: z.strictObject({ instance: componentInstanceSchema }),
  })
  .describe("A section that is an instance of a component: no children of its own, only overrides.");

export interface InstanceSectionBlock {
  id: BlockId;
  type: "section";
  parentId: typeof ROOT_BLOCK_ID;
  childrenIds: BlockId[];
  properties: { instance: ComponentInstance };
}

export const componentDefinitionSchema = z
  .strictObject({
    name: z.string().min(1).max(80).describe("A short human name, e.g. \"Product card\"."),
    rootId: sectionBlockIdSchema.describe("Id of the definition's section, the root of `blocks`."),
    blocks: z
      .record(blockIdSchema, blockSchema)
      .describe("The definition as a closed flat subtree rooted at rootId (whose parentId is \"root\")."),
  })
  .describe("A base component: a section subtree defined once and placed as instances.");

export type ComponentDefinition = z.infer<typeof componentDefinitionSchema>;

export const componentsSchema = z.record(componentIdSchema, componentDefinitionSchema);

export type ComponentDefinitions = Record<ComponentId, ComponentDefinition>;

export const componentRootBlockSchema = rootBlockSchema.extend({
  properties: z.strictObject({
    globals: globalStylesSchema.optional(),
    components: componentsSchema,
  }),
});

/*
  A block as STORED: any ordinary block, an instance section or a root
  carrying component definitions. The ordinary schema is tried first and
  its issues are the ones reported, so a document without components is
  validated (and its errors read) exactly as before.
*/
export const storedBlockSchema = z.unknown().transform((value, context): Block => {
  const ordinary = blockSchema.safeParse(value);
  if (ordinary.success) return ordinary.data;
  const properties = (value as { properties?: Record<string, unknown> } | null)?.properties;
  const variant =
    properties?.instance !== undefined
      ? instanceSectionBlockSchema
      : properties?.components !== undefined
        ? componentRootBlockSchema
        : null;
  if (variant === null) {
    for (const issue of ordinary.error.issues) context.addIssue(issue as never);
    return z.NEVER;
  }
  /*
    A block that carries component data is judged (and its errors read) by
    the component shape it claims.
  */
  const parsed = variant.safeParse(value);
  if (parsed.success) return parsed.data as unknown as Block;
  for (const issue of parsed.error.issues) context.addIssue(issue as never);
  return z.NEVER;
});

/*
  ---------------------------------------------------------------------------
  Readers
  ---------------------------------------------------------------------------
*/

export function getComponentInstance(block: Block | undefined): ComponentInstance | undefined {
  if (block?.type !== "section") return undefined;
  const instance = (block.properties as Record<string, unknown>).instance;
  return instance === undefined ? undefined : (instance as ComponentInstance);
}

export function isInstanceSection(block: Block | undefined): block is Block & InstanceSectionBlock {
  return getComponentInstance(block) !== undefined;
}

export function getComponents(document: EmailDocument): ComponentDefinitions | undefined {
  const root = document[ROOT_BLOCK_ID];
  if (root?.type !== "root") return undefined;
  return (root.properties as Record<string, unknown>).components as ComponentDefinitions | undefined;
}

/*
  Does the document use components at all? False for every document made
  without the flag, which is what keeps those documents on the exact old
  code paths.
*/
export function getHasComponents(document: EmailDocument): boolean {
  if (getComponents(document) !== undefined) return true;
  const root = document[ROOT_BLOCK_ID];
  return (root?.childrenIds ?? []).some((id) => isInstanceSection(document[id]));
}

/*
  Instance section ids of one component (or all), in document order.
*/
export function getInstanceIds(document: EmailDocument, componentId?: ComponentId): BlockId[] {
  const root = document[ROOT_BLOCK_ID];
  return (root?.childrenIds ?? []).filter((id) => {
    const instance = getComponentInstance(document[id]);
    return instance !== undefined && (componentId === undefined || instance.componentId === componentId);
  });
}

/*
  Every id a component definition uses, so new document blocks avoid them.
*/
export function getComponentBlockIds(document: EmailDocument): Set<BlockId> {
  const ids = new Set<BlockId>();
  for (const definition of Object.values(getComponents(document) ?? {})) {
    for (const id of Object.keys(definition.blocks)) ids.add(id);
  }
  return ids;
}

/*
  The definition's blocks root-first, pre-order.
*/
export function getDefinitionBlocksInOrder(definition: ComponentDefinition): Block[] {
  const ordered: Block[] = [];
  const walk = (id: BlockId) => {
    const block = definition.blocks[id];
    if (block === undefined || ordered.includes(block)) return;
    ordered.push(block);
    for (const childId of block.childrenIds) walk(childId);
  };
  walk(definition.rootId);
  return ordered;
}

/*
  The root with its components replaced (removed when `components` is
  empty, so a document whose last component goes reads exactly as one that
  never had any).
*/
export function withComponents({
  document,
  components,
}: {
  document: EmailDocument;
  components: ComponentDefinitions;
}): EmailDocument {
  const root = document[ROOT_BLOCK_ID] as RootBlock;
  const { components: _previous, ...rest } = root.properties as Record<string, unknown>;
  void _previous;
  const properties = Object.keys(components).length === 0 ? rest : { ...rest, components };
  return { ...document, [ROOT_BLOCK_ID]: { ...root, properties } as unknown as Block };
}

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export function generateComponentId(random: RandomFn = Math.random): ComponentId {
  let suffix = "";
  for (let index = 0; index < BLOCK_ID_SUFFIX_LENGTH; index += 1) {
    suffix += ID_ALPHABET[Math.floor(random() * ID_ALPHABET.length) % ID_ALPHABET.length];
  }
  return `${COMPONENT_ID_PREFIX}_${suffix}`;
}

/*
  A deterministic 4-character suffix for a seed (FNV-1a), so the same
  document always expands to the same ids.
*/
export function hashIdSuffix(seed: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  let suffix = "";
  for (let index = 0; index < BLOCK_ID_SUFFIX_LENGTH; index += 1) {
    suffix += ID_ALPHABET[hash % ID_ALPHABET.length];
    hash = Math.floor(hash / ID_ALPHABET.length);
  }
  return suffix;
}

/*
  A fresh id with the same type prefix as `templateId`, derived from
  `seed` and unique against `takenIds` (which it then joins).
*/
export function deriveUniqueId({
  templateId,
  seed,
  takenIds,
}: {
  templateId: BlockId;
  seed: string;
  takenIds: Set<BlockId>;
}): BlockId {
  const prefix = templateId.slice(0, templateId.indexOf("_"));
  for (let salt = 0; ; salt += 1) {
    const id = `${prefix}_${hashIdSuffix(salt === 0 ? seed : `${seed}#${salt}`)}`;
    if (!takenIds.has(id)) {
      takenIds.add(id);
      return id;
    }
  }
}
