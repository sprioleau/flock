import type { Block } from "../schema/blocks";
import { ROOT_BLOCK_ID, type BlockId } from "../schema/ids";
import type { EmailDocument } from "../store/document";
import {
  deriveUniqueId,
  getComponentInstance,
  getComponents,
  getDefinitionBlocksInOrder,
  getHasComponents,
  withComponents,
  type ComponentDefinition,
  type InstanceOverrides,
} from "./schema";

/*
  Expansion: an instance becomes the ordinary blocks it stands for.

  Pure and deterministic. The instance section keeps its own id; every
  descendant gets an id derived from the instance id and the stable child
  id, so the same document always expands to the same ids. A document
  without components is returned as the very same object, which is what
  keeps rendering byte-identical for every document made without the flag.
*/

/*
  One instance as ordinary blocks, root-first. `takenIds` holds every id
  the result must avoid; the new ids join it.
*/
export function buildInstanceBlocks({
  definition,
  instanceId,
  overrides,
  takenIds,
}: {
  definition: ComponentDefinition;
  instanceId: BlockId;
  overrides: InstanceOverrides;
  takenIds: Set<BlockId>;
}): Block[] {
  const ordered = getDefinitionBlocksInOrder(definition);
  const idByDefinitionId = new Map<BlockId, BlockId>([[definition.rootId, instanceId]]);
  for (const block of ordered.slice(1)) {
    idByDefinitionId.set(
      block.id,
      deriveUniqueId({ templateId: block.id, seed: `${instanceId}/${block.id}`, takenIds }),
    );
  }
  return ordered.map((block) => {
    const ownOverrides = overrides[block.id] ?? {};
    return {
      ...block,
      id: idByDefinitionId.get(block.id)!,
      parentId: block.id === definition.rootId ? ROOT_BLOCK_ID : idByDefinitionId.get(block.parentId as BlockId)!,
      childrenIds: block.childrenIds.map((childId) => idByDefinitionId.get(childId)!),
      properties: { ...(block.properties as Record<string, unknown>), ...structuredClone(ownOverrides) },
    } as Block;
  });
}

/*
  The whole document with every instance expanded and the component
  definitions dropped from the root: an ordinary document any renderer,
  checker or exporter already understands.
*/
export function expandComponentInstances(document: EmailDocument): EmailDocument {
  if (!getHasComponents(document)) return document;
  const components = getComponents(document) ?? {};
  const expanded: EmailDocument = withComponents({ document, components: {} });
  const takenIds = new Set<BlockId>(Object.keys(document));
  const root = document[ROOT_BLOCK_ID];
  for (const sectionId of root?.childrenIds ?? []) {
    const instance = getComponentInstance(document[sectionId]);
    if (instance === undefined) continue;
    const definition = components[instance.componentId];
    if (definition === undefined) continue;
    for (const block of buildInstanceBlocks({
      definition,
      instanceId: sectionId,
      overrides: instance.overrides,
      takenIds,
    })) {
      expanded[block.id] = block;
    }
  }
  return expanded;
}
