import type { Block } from "../schema/blocks";
import { ROOT_BLOCK_ID, type BlockId } from "../schema/ids";
import type { EmailDocument } from "../store/document";
import {
  deriveUniqueId,
  getComponentBlockIds,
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
  keeps every path byte-identical for documents that never used them.

  Expansion and detach share one id plan (planInstanceIds), so an
  instance detached in place keeps exactly the ids the editor already
  shows for it: a selection or an op aimed at an expanded child stays
  valid across the detach.
*/

/*
  One instance as ordinary blocks, root-first, under the ids `idByChildId`
  assigns (stable child id to expanded id).
*/
function buildBlocksFromPlan({
  definition,
  idByChildId,
  overrides,
}: {
  definition: ComponentDefinition;
  idByChildId: ReadonlyMap<BlockId, BlockId>;
  overrides: InstanceOverrides;
}): Block[] {
  return getDefinitionBlocksInOrder(definition).map((block) => {
    const ownOverrides = overrides[block.id] ?? {};
    return {
      ...block,
      id: idByChildId.get(block.id)!,
      parentId: block.id === definition.rootId ? ROOT_BLOCK_ID : idByChildId.get(block.parentId as BlockId)!,
      childrenIds: block.childrenIds.map((childId) => idByChildId.get(childId)!),
      properties: { ...(block.properties as Record<string, unknown>), ...structuredClone(ownOverrides) },
    } as Block;
  });
}

/*
  The expanded id of every child of one instance. `takenIds` holds every
  id the result must avoid; the new ids join it.
*/
function planIdsForInstance({
  definition,
  instanceId,
  takenIds,
}: {
  definition: ComponentDefinition;
  instanceId: BlockId;
  takenIds: Set<BlockId>;
}): Map<BlockId, BlockId> {
  const idByChildId = new Map<BlockId, BlockId>([[definition.rootId, instanceId]]);
  for (const block of getDefinitionBlocksInOrder(definition).slice(1)) {
    idByChildId.set(
      block.id,
      deriveUniqueId({ templateId: block.id, seed: `${instanceId}/${block.id}`, takenIds }),
    );
  }
  return idByChildId;
}

/*
  The id plan for every instance in the document, in document order: per
  instance section id, the map from stable child id to expanded id. Ids
  avoid the document's own ids and every component definition id.
*/
export function planInstanceIds(document: EmailDocument): Map<BlockId, Map<BlockId, BlockId>> {
  const plans = new Map<BlockId, Map<BlockId, BlockId>>();
  if (!getHasComponents(document)) return plans;
  const components = getComponents(document) ?? {};
  const takenIds = new Set<BlockId>([...Object.keys(document), ...getComponentBlockIds(document)]);
  for (const sectionId of document[ROOT_BLOCK_ID]?.childrenIds ?? []) {
    const instance = getComponentInstance(document[sectionId]);
    const definition = instance === undefined ? undefined : components[instance.componentId];
    if (definition === undefined) continue;
    plans.set(sectionId, planIdsForInstance({ definition, instanceId: sectionId, takenIds }));
  }
  return plans;
}

/*
  One instance as ordinary blocks, root-first, under the same ids the
  document's expansion gives it (detachInstance uses this).
*/
export function buildInstanceBlocks({
  document,
  instanceId,
}: {
  document: EmailDocument;
  instanceId: BlockId;
}): Block[] {
  const instance = getComponentInstance(document[instanceId]);
  const definition = instance === undefined ? undefined : (getComponents(document) ?? {})[instance.componentId];
  const idByChildId = planInstanceIds(document).get(instanceId);
  if (instance === undefined || definition === undefined || idByChildId === undefined) return [];
  return buildBlocksFromPlan({ definition, idByChildId, overrides: instance.overrides });
}

/*
  Built blocks per instance block object, so an unchanged instance expands
  to the very same block objects every time: the editor re-expands on every
  edit, and stable references keep unchanged sections from re-rendering.
*/
interface CachedExpansion {
  definition: ComponentDefinition;
  idsKey: string;
  blocks: Block[];
}

const expansionCache = new WeakMap<Block, CachedExpansion>();

/*
  The whole document with every instance expanded and the component
  definitions dropped from the root: an ordinary document any renderer,
  checker or exporter already understands.
*/
export function expandComponentInstances(document: EmailDocument): EmailDocument {
  if (!getHasComponents(document)) return document;
  const components = getComponents(document) ?? {};
  const expanded: EmailDocument = withComponents({ document, components: {} });
  for (const [instanceId, idByChildId] of planInstanceIds(document)) {
    const instanceBlock = document[instanceId]!;
    const instance = getComponentInstance(instanceBlock)!;
    const definition = components[instance.componentId]!;
    const idsKey = [...idByChildId.values()].join(",");
    const cached = expansionCache.get(instanceBlock);
    const blocks =
      cached !== undefined && cached.definition === definition && cached.idsKey === idsKey
        ? cached.blocks
        : buildBlocksFromPlan({ definition, idByChildId, overrides: instance.overrides });
    expansionCache.set(instanceBlock, { definition, idsKey, blocks });
    for (const block of blocks) expanded[block.id] = block;
  }
  return expanded;
}

/*
  Where an expanded block comes from: its instance section and the
  component's stable child id (the definition's root id for the instance
  section itself). Ordinary blocks are absent from the map.
*/
export interface ExpandedBlockOrigin {
  instanceId: BlockId;
  childId: BlockId;
  componentId: string;
}

export function getExpandedBlockOrigins(document: EmailDocument): Map<BlockId, ExpandedBlockOrigin> {
  const origins = new Map<BlockId, ExpandedBlockOrigin>();
  for (const [instanceId, idByChildId] of planInstanceIds(document)) {
    const componentId = getComponentInstance(document[instanceId])!.componentId;
    for (const [childId, expandedId] of idByChildId) origins.set(expandedId, { instanceId, childId, componentId });
  }
  return origins;
}

/*
  The id a comment should anchor to for `blockId`: "<instance>/<child>" for
  a block inside a component instance (so it survives a detach and is
  resolved with resolveCommentAnchorBlockId), the id itself otherwise.
*/
export function toCommentAnchorBlockId({ storedDoc, blockId }: { storedDoc: EmailDocument; blockId: BlockId }): string {
  if (storedDoc[blockId] !== undefined) return blockId;
  const origin = getExpandedBlockOrigins(storedDoc).get(blockId);
  return origin === undefined ? blockId : `${origin.instanceId}/${origin.childId}`;
}
