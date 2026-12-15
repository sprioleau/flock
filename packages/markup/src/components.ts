import {
  COMPONENT_OVERRIDABLE_PROPERTIES,
  ROOT_BLOCK_ID,
  getComponentInstance,
  getComponents,
  getDefinitionBlocksInOrder,
  type Block,
  type BlockId,
  type BlockType,
  type ComponentDefinition,
  type ComponentDefinitions,
  type EmailDocument,
  type InstanceOverrides,
} from "@flock/email-sdk";
import { PROPERTY_KINDS_BY_BLOCK_TYPE, type PropertyValueKind } from "./property-types";

/*
  Component instances in markup (behind FLOCK_COMPONENT_INSTANCES).

  A definition is shown once, before the sections, and every instance is a
  <use> that carries only what it overrides:

    <component id=cmp_card name="Product card">
      <section id=sec_card paddingTop=24>
        <image id=img_card src="https://…/a.jpg" alt="House blend" />
        <text id=txt_card><h3>House blend</h3></text>
      </section>
    </component>
    <use id=sec_ab12 component=cmp_card />
    <use id=sec_cd34 component=cmp_card img_card.src="https://…/b.jpg" surface=band>
      <text ref=txt_card><h3>Decaf</h3></text>
    </use>

  - `<childId>.<property>=value` overrides one property of one child;
  - a bare attribute overrides the component's section;
  - a text override is written as <text ref=<childId>> with the words inside.

  The definition's ids are the stable ids overrides are keyed by. A
  document without components never reaches this module, which is what
  keeps every existing view byte-identical.
*/

export const USE_TAG = "use";
export const COMPONENT_TAG = "component";
export const TEXT_OVERRIDE_REF = "ref";

/*
  `cmp_x/child` or `sec_instance/child`.
*/
export const PATH_SEPARATOR = "/";

/*
  The value kind of an overridable property (src is a string, focalPoint an
  object), read from the same schema-derived map the rest of markup uses.
*/
export function getOverrideKind({
  blockType,
  name,
}: {
  blockType: string | undefined;
  name: string;
}): PropertyValueKind | undefined {
  if (blockType !== undefined) return PROPERTY_KINDS_BY_BLOCK_TYPE.get(blockType)?.get(name);
  for (const kinds of PROPERTY_KINDS_BY_BLOCK_TYPE.values()) {
    const kind = kinds.get(name);
    if (kind !== undefined) return kind;
  }
  return undefined;
}

/*
  The attributes and text overrides of one instance, in a stable order:
  section-level first, then children in definition order.
*/
export function splitInstanceOverrides({
  definition,
  overrides,
}: {
  definition: ComponentDefinition | undefined;
  overrides: InstanceOverrides;
}): { attributes: [string, unknown][]; texts: [BlockId, unknown][] } {
  const attributes: [string, unknown][] = [];
  const texts: [BlockId, unknown][] = [];
  const orderedIds =
    definition === undefined
      ? Object.keys(overrides)
      : [
          ...getDefinitionBlocksInOrder(definition).map((block) => block.id),
          ...Object.keys(overrides).filter((id) => definition.blocks[id] === undefined),
        ];
  for (const childId of orderedIds) {
    const properties = overrides[childId];
    if (properties === undefined) continue;
    const isSectionLevel = childId === definition?.rootId;
    const childType = definition?.blocks[childId]?.type;
    for (const [name, value] of Object.entries(properties)) {
      if (name === "text" && childType === "text") {
        texts.push([childId, value]);
        continue;
      }
      attributes.push([isSectionLevel ? name : `${childId}.${name}`, value]);
    }
  }
  return { attributes, texts };
}

/*
  An instance's overrides read back from a <use> tag's attributes and its
  <text ref> children (already parsed into text docs).
*/
export function readInstanceOverrides({
  attributes,
  texts,
  definition,
  parseValue,
}: {
  attributes: Record<string, string>;
  texts: ReadonlyArray<readonly [BlockId, unknown]>;
  definition: ComponentDefinition | undefined;
  parseValue: (input: { rawValue: string; kind: PropertyValueKind | undefined }) => unknown;
}): InstanceOverrides {
  const overrides: InstanceOverrides = {};
  const put = ({ childId, name, value }: { childId: BlockId; name: string; value: unknown }) => {
    overrides[childId] = { ...(overrides[childId] ?? {}), [name]: value };
  };
  for (const [attributeName, rawValue] of Object.entries(attributes)) {
    if (attributeName === "id" || attributeName === COMPONENT_TAG) continue;
    const dot = attributeName.indexOf(".");
    const childId = dot === -1 ? (definition?.rootId ?? ROOT_BLOCK_ID) : attributeName.slice(0, dot);
    const name = dot === -1 ? attributeName : attributeName.slice(dot + 1);
    const blockType = definition?.blocks[childId]?.type;
    put({ childId, name, value: parseValue({ rawValue, kind: getOverrideKind({ blockType, name }) }) });
  }
  for (const [childId, text] of texts) put({ childId, name: "text", value: text });
  return overrides;
}

/*
  Every component definition in the document, keyed by id (empty when none).
*/
export function getDefinitions(doc: EmailDocument): ComponentDefinitions {
  return getComponents(doc) ?? {};
}

/*
  The definition blocks as a document of their own, so the ordinary block
  serializers can print them.
*/
export function getDefinitionDocument(definition: ComponentDefinition): EmailDocument {
  return definition.blocks;
}

export function getOverridableNames(blockType: string): readonly string[] {
  return COMPONENT_OVERRIDABLE_PROPERTIES[blockType as BlockType] ?? [];
}

/*
  What an address names: an ordinary block, one child of an instance, or a
  block of a component's base.
*/
export type ResolvedAddress =
  | { kind: "block"; id: BlockId }
  | { kind: "instance"; instanceId: BlockId; componentId: string; definition: ComponentDefinition }
  | {
      kind: "instanceChild";
      instanceId: BlockId;
      componentId: string;
      definition: ComponentDefinition;
      child: Block;
    }
  | { kind: "component"; componentId: string; definition: ComponentDefinition }
  | { kind: "componentChild"; componentId: string; definition: ComponentDefinition; child: Block };

export function resolveAddress({ doc, ref }: { doc: EmailDocument; ref: string }): ResolvedAddress {
  const definitions = getDefinitions(doc);
  const separator = ref.indexOf(PATH_SEPARATOR);
  const head = separator === -1 ? ref : ref.slice(0, separator);
  const childId = separator === -1 ? undefined : ref.slice(separator + 1);
  const headDefinition = definitions[head];
  if (headDefinition !== undefined) {
    if (childId === undefined) return { kind: "component", componentId: head, definition: headDefinition };
    const child = headDefinition.blocks[childId];
    if (child === undefined) throw new Error(`Component ${head} has no block ${childId}.`);
    return { kind: "componentChild", componentId: head, definition: headDefinition, child };
  }
  const instance = getComponentInstance(doc[head]);
  const instanceDefinition = instance === undefined ? undefined : definitions[instance.componentId];
  if (instance !== undefined && instanceDefinition !== undefined) {
    if (childId === undefined) {
      return { kind: "instance", instanceId: head, componentId: instance.componentId, definition: instanceDefinition };
    }
    const child = instanceDefinition.blocks[childId];
    if (child === undefined) throw new Error(`Component ${instance.componentId} has no block ${childId}.`);
    return {
      kind: "instanceChild",
      instanceId: head,
      componentId: instance.componentId,
      definition: instanceDefinition,
      child,
    };
  }
  return { kind: "block", id: ref };
}

/*
  The component a definition block id belongs to, for a hint when a model
  addresses a base block as if it were in the email.
*/
export function findComponentOwning({ doc, id }: { doc: EmailDocument; id: BlockId }): string | undefined {
  for (const [componentId, definition] of Object.entries(getDefinitions(doc))) {
    if (definition.blocks[id] !== undefined) return componentId;
  }
  return undefined;
}
