import type { OperationError } from "../operations/apply";
import type { Operation } from "../operations/ops";
import { blockSchema, type Block } from "../schema/blocks";
import { ROOT_BLOCK_ID, type BlockId, type BlockType } from "../schema/ids";
import type { EmailDocument } from "../store/document";
import { buildInstanceBlocks } from "./expand";
import { getComponentDepthError } from "./storage";
import type {
  CreateComponentOperation,
  DefineComponentOperation,
  DetachInstanceOperation,
  DissolveComponentOperation,
  PlaceInstanceOperation,
  ReplaceSectionOperation,
  SetInstanceOverrideOperation,
} from "./ops";
import {
  COMPONENT_OVERRIDABLE_PROPERTIES,
  deriveUniqueId,
  getComponentBlockIds,
  getComponentInstance,
  getComponents,
  getDefinitionBlocksInOrder,
  getInstanceIds,
  isInstanceSection,
  withComponents,
  type ComponentDefinition,
  type InstanceOverrides,
} from "./schema";

/*
  Handlers for the component operations (see ./ops.ts). Each returns the
  new document and the exact inverse; applyOperation then re-validates the
  whole result (schema, integrity and the component rules) as it does for
  every operation.
*/

type ComponentOpResult =
  | { isOk: true; doc: EmailDocument; inverse: Operation }
  | { isOk: false; errors: OperationError[] };

function fail(error: OperationError): ComponentOpResult {
  return { isOk: false, errors: [error] };
}

function checkPayloadDepth({ value, what, blockId }: { value: unknown; what: string; blockId?: BlockId }): OperationError | null {
  const message = getComponentDepthError({ value, what });
  return message === null
    ? null
    : { code: "op_validation_failed", message, ...(blockId === undefined ? {} : { blockId }) };
}

function getSubtree(document: EmailDocument, rootId: BlockId): Block[] {
  const ordered: Block[] = [];
  const walk = (id: BlockId) => {
    const block = document[id];
    if (block === undefined) return;
    ordered.push(block);
    for (const childId of block.childrenIds) walk(childId);
  };
  walk(rootId);
  return ordered;
}

function withoutIds(document: EmailDocument, ids: Iterable<BlockId>): EmailDocument {
  const next = { ...document };
  for (const id of ids) delete next[id];
  return next;
}

function toInstanceSection({
  sectionId,
  componentId,
  overrides,
}: {
  sectionId: BlockId;
  componentId: string;
  overrides: InstanceOverrides;
}): Block {
  return {
    id: sectionId,
    type: "section",
    parentId: ROOT_BLOCK_ID,
    childrenIds: [],
    properties: { instance: { componentId, overrides } },
  } as unknown as Block;
}

function requireSection({ document, id }: { document: EmailDocument; id: BlockId }): Block | OperationError {
  const block = document[id];
  if (block === undefined) {
    return { code: "target_not_found", message: `Block "${id}" does not exist in the document.`, blockId: id };
  }
  if (block.type !== "section") {
    return { code: "wrong_block_type", message: `Block "${id}" is a ${block.type}, not a section.`, blockId: id };
  }
  return block;
}

function isError(value: Block | OperationError): value is OperationError {
  return "code" in value;
}

export function applyCreateComponent(document: EmailDocument, op: CreateComponentOperation): ComponentOpResult {
  const section = requireSection({ document, id: op.sectionId });
  if (isError(section)) return fail(section);
  if (isInstanceSection(section)) {
    return fail({
      code: "wrong_block_type",
      message: `Section "${op.sectionId}" is already an instance of "${getComponentInstance(section)!.componentId}".`,
      blockId: op.sectionId,
    });
  }
  if (section.childrenIds.length === 0) {
    return fail({
      code: "op_validation_failed",
      message: `Section "${op.sectionId}" is empty; a component needs at least one block.`,
      blockId: op.sectionId,
    });
  }
  const components = getComponents(document) ?? {};
  if (components[op.componentId] !== undefined) {
    return fail({
      code: "duplicate_block_id",
      message: `A component with id "${op.componentId}" already exists; pick a fresh id.`,
    });
  }
  const subtree = getSubtree(document, op.sectionId);
  const takenIds = new Set<BlockId>([...Object.keys(document), ...getComponentBlockIds(document)]);
  const rootId =
    op.rootId ?? deriveUniqueId({ templateId: op.sectionId, seed: `${op.componentId}/root`, takenIds });
  if (op.rootId !== undefined && takenIds.has(op.rootId)) {
    return fail({
      code: "duplicate_block_id",
      message: `The id "${op.rootId}" is already used; omit rootId to have one made.`,
      blockId: op.rootId,
    });
  }
  const blocks: Record<BlockId, Block> = {};
  for (const block of subtree) {
    if (block.id === op.sectionId) {
      blocks[rootId] = { ...block, id: rootId } as Block;
    } else {
      blocks[block.id] = (block.parentId === op.sectionId ? { ...block, parentId: rootId } : block) as Block;
    }
  }
  const definition: ComponentDefinition = { name: op.componentName, rootId, blocks };
  const tooDeep = checkPayloadDepth({ value: definition, what: `Section "${op.sectionId}" as a component`, blockId: op.sectionId });
  if (tooDeep !== null) return fail(tooDeep);
  const withoutSubtree = withoutIds(
    document,
    subtree.map((block) => block.id),
  );
  withoutSubtree[op.sectionId] = toInstanceSection({
    sectionId: op.sectionId,
    componentId: op.componentId,
    overrides: {},
  });
  return {
    isOk: true,
    doc: withComponents({
      document: withoutSubtree,
      components: { ...components, [op.componentId]: definition },
    }),
    inverse: { name: "dissolveComponent", componentId: op.componentId },
  };
}

export function applyDissolveComponent(document: EmailDocument, op: DissolveComponentOperation): ComponentOpResult {
  const components = getComponents(document) ?? {};
  const definition = components[op.componentId];
  if (definition === undefined) {
    return fail({ code: "target_not_found", message: `Component "${op.componentId}" is not defined.` });
  }
  const instanceIds = getInstanceIds(document, op.componentId);
  if (instanceIds.length !== 1) {
    return fail({
      code: "op_validation_failed",
      message: `Component "${op.componentId}" has ${instanceIds.length} instances; only a component with exactly one can be dissolved. Detach instances instead.`,
    });
  }
  const instanceId = instanceIds[0]!;
  const instance = getComponentInstance(document[instanceId])!;
  if (Object.keys(instance.overrides).length > 0) {
    return fail({
      code: "op_validation_failed",
      message: `Instance "${instanceId}" has overrides; detach it instead.`,
      blockId: instanceId,
    });
  }
  const { [op.componentId]: _removed, ...rest } = components;
  void _removed;
  const next = withComponents({ document, components: rest });
  for (const block of getDefinitionBlocksInOrder(definition)) {
    if (block.id === definition.rootId) {
      next[instanceId] = { ...block, id: instanceId, parentId: ROOT_BLOCK_ID } as Block;
    } else {
      if (next[block.id] !== undefined) {
        return fail({
          code: "duplicate_block_id",
          message: `The id "${block.id}" is already used in the email.`,
          blockId: block.id,
        });
      }
      next[block.id] = (block.parentId === definition.rootId ? { ...block, parentId: instanceId } : block) as Block;
    }
  }
  return {
    isOk: true,
    doc: next,
    inverse: {
      name: "createComponent",
      sectionId: instanceId,
      componentId: op.componentId,
      componentName: definition.name,
      rootId: definition.rootId,
    },
  };
}

export function applyDefineComponent(document: EmailDocument, op: DefineComponentOperation): ComponentOpResult {
  const components = getComponents(document) ?? {};
  const previous = components[op.componentId];
  const inverse: Operation = {
    name: "defineComponent",
    componentId: op.componentId,
    component: previous === undefined ? null : structuredClone(previous),
  };
  if (op.component === null) {
    if (previous === undefined) {
      return fail({ code: "target_not_found", message: `Component "${op.componentId}" is not defined.` });
    }
    const instanceIds = getInstanceIds(document, op.componentId);
    if (instanceIds.length > 0) {
      return fail({
        code: "op_validation_failed",
        message: `Component "${op.componentId}" still has instances (${instanceIds.join(", ")}); remove or detach them first.`,
      });
    }
    const { [op.componentId]: _removed, ...rest } = components;
    void _removed;
    return { isOk: true, doc: withComponents({ document, components: rest }), inverse };
  }
  const tooDeep = checkPayloadDepth({ value: op.component, what: `Component "${op.componentId}"` });
  if (tooDeep !== null) return fail(tooDeep);
  return {
    isOk: true,
    doc: withComponents({ document, components: { ...components, [op.componentId]: op.component } }),
    inverse,
  };
}

export function applyPlaceInstance(document: EmailDocument, op: PlaceInstanceOperation): ComponentOpResult {
  if (document[op.sectionId] !== undefined || getComponentBlockIds(document).has(op.sectionId)) {
    return fail({
      code: "duplicate_block_id",
      message: `A block with id "${op.sectionId}" already exists; generate a fresh id.`,
      blockId: op.sectionId,
    });
  }
  if ((getComponents(document) ?? {})[op.componentId] === undefined) {
    return fail({ code: "target_not_found", message: `Component "${op.componentId}" is not defined.` });
  }
  const root = document[ROOT_BLOCK_ID]!;
  if (op.index > root.childrenIds.length) {
    return fail({
      code: "index_out_of_range",
      message: `Index ${op.index} is out of range: the email has ${root.childrenIds.length} sections (valid: 0–${root.childrenIds.length}).`,
      blockId: ROOT_BLOCK_ID,
    });
  }
  const tooDeep = checkPayloadDepth({ value: op.overrides ?? {}, what: `The overrides of instance "${op.sectionId}"`, blockId: op.sectionId });
  if (tooDeep !== null) return fail(tooDeep);
  const childrenIds = [...root.childrenIds];
  childrenIds.splice(op.index, 0, op.sectionId);
  return {
    isOk: true,
    doc: {
      ...document,
      [ROOT_BLOCK_ID]: { ...root, childrenIds } as Block,
      [op.sectionId]: toInstanceSection({
        sectionId: op.sectionId,
        componentId: op.componentId,
        overrides: structuredClone(op.overrides ?? {}),
      }),
    },
    inverse: { name: "removeBlock", blockId: op.sectionId },
  };
}

/*
  removeBlock on an instance section: a plain removal whose inverse places
  the instance back (restoreBlocks only carries ordinary blocks).
*/
export function applyRemoveInstance(document: EmailDocument, blockId: BlockId): ComponentOpResult {
  const instance = getComponentInstance(document[blockId])!;
  const root = document[ROOT_BLOCK_ID]!;
  const index = (root.childrenIds as BlockId[]).indexOf(blockId);
  const next = withoutIds(document, [blockId]);
  next[ROOT_BLOCK_ID] = { ...root, childrenIds: root.childrenIds.filter((id) => id !== blockId) } as Block;
  return {
    isOk: true,
    doc: next,
    inverse: {
      name: "placeInstance",
      sectionId: blockId,
      componentId: instance.componentId,
      index,
      ...(Object.keys(instance.overrides).length > 0 ? { overrides: structuredClone(instance.overrides) } : {}),
    },
  };
}

export function applySetInstanceOverride(
  document: EmailDocument,
  op: SetInstanceOverrideOperation,
): ComponentOpResult {
  const block = document[op.blockId];
  const instance = getComponentInstance(block);
  if (block === undefined || instance === undefined) {
    return fail({
      code: block === undefined ? "target_not_found" : "wrong_block_type",
      message: `Block "${op.blockId}" is not a component instance.`,
      blockId: op.blockId,
    });
  }
  const definition = (getComponents(document) ?? {})[instance.componentId];
  const child = definition?.blocks[op.childId];
  if (definition === undefined || child === undefined) {
    return fail({
      code: "target_not_found",
      message: `Component "${instance.componentId}" has no block "${op.childId}".`,
      blockId: op.blockId,
      relatedBlockId: op.childId,
    });
  }
  const allowed = COMPONENT_OVERRIDABLE_PROPERTIES[child.type as BlockType] ?? [];
  const disallowed = Object.keys(op.properties).filter((name) => !allowed.includes(name));
  if (disallowed.length > 0) {
    return fail({
      code: "op_validation_failed",
      message: `An instance cannot override ${disallowed.join(", ")} on a ${child.type}. ${
        allowed.length === 0 ? "This block type has no overridable properties" : `Overridable: ${allowed.join(", ")}`
      }; change the component or detach the instance for anything else.`,
      blockId: op.blockId,
      relatedBlockId: op.childId,
    });
  }
  const previous = instance.overrides[op.childId] ?? {};
  const nextChildOverrides: Record<string, unknown> = { ...previous };
  const inverseProperties: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(op.properties)) {
    inverseProperties[name] = name in previous ? structuredClone(previous[name]) : null;
    if (value === null) delete nextChildOverrides[name];
    else nextChildOverrides[name] = structuredClone(value);
  }
  const merged = { ...child, properties: { ...(child.properties as Record<string, unknown>), ...nextChildOverrides } };
  const parsed = blockSchema.safeParse(merged);
  if (!parsed.success) {
    return fail({
      code: "schema_validation_failed",
      message: `That override would leave "${op.childId}" invalid: ${parsed.error.issues
        .map((issue) => `${issue.path.map(String).join(".")}: ${issue.message}`)
        .join("; ")}`,
      blockId: op.blockId,
      relatedBlockId: op.childId,
    });
  }
  const overrides = { ...instance.overrides };
  if (Object.keys(nextChildOverrides).length === 0) delete overrides[op.childId];
  else overrides[op.childId] = nextChildOverrides;
  const tooDeep = checkPayloadDepth({ value: overrides, what: `The overrides of instance "${op.blockId}"`, blockId: op.blockId });
  if (tooDeep !== null) return fail(tooDeep);
  return {
    isOk: true,
    doc: {
      ...document,
      [op.blockId]: toInstanceSection({ sectionId: op.blockId, componentId: instance.componentId, overrides }),
    },
    inverse: { name: "setInstanceOverride", blockId: op.blockId, childId: op.childId, properties: inverseProperties },
  };
}

export function applyDetachInstance(document: EmailDocument, op: DetachInstanceOperation): ComponentOpResult {
  const block = document[op.blockId];
  const instance = getComponentInstance(block);
  if (block === undefined || instance === undefined) {
    return fail({
      code: block === undefined ? "target_not_found" : "wrong_block_type",
      message: `Block "${op.blockId}" is not a component instance.`,
      blockId: op.blockId,
    });
  }
  const definition = (getComponents(document) ?? {})[instance.componentId];
  if (definition === undefined) {
    return fail({ code: "target_not_found", message: `Component "${instance.componentId}" is not defined.` });
  }
  /*
    The same ids the expansion shows for this instance, so whatever already
    points at an expanded child (a selection, the op that caused the
    detach) still finds it afterwards.
  */
  const blocks = buildInstanceBlocks({ document, instanceId: op.blockId });
  const next = { ...document };
  for (const expanded of blocks) next[expanded.id] = expanded;
  return {
    isOk: true,
    doc: next,
    inverse: { name: "replaceSection", section: structuredClone(block), children: [] },
  };
}

export function applyReplaceSection(document: EmailDocument, op: ReplaceSectionOperation): ComponentOpResult {
  const section = op.section;
  const current = requireSection({ document, id: section.id });
  if (isError(current)) return fail(current);
  const oldSubtree = getSubtree(document, section.id);
  const next = withoutIds(
    document,
    oldSubtree.map((block) => block.id),
  );
  const newIds = new Set<BlockId>([section.id]);
  for (const child of op.children) {
    if (next[child.id] !== undefined || newIds.has(child.id)) {
      return fail({
        code: "duplicate_block_id",
        message: `Block id "${child.id}" is already used.`,
        blockId: child.id,
      });
    }
    newIds.add(child.id);
  }
  next[section.id] = { ...section, parentId: ROOT_BLOCK_ID } as Block;
  for (const child of op.children) next[child.id] = child;
  return {
    isOk: true,
    doc: next,
    inverse: {
      name: "replaceSection",
      section: structuredClone(oldSubtree[0]!),
      children: structuredClone(oldSubtree.slice(1)),
    },
  };
}
