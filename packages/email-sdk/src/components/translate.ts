import { classifyActionErrors } from "../actions/taxonomy";
import {
  dispatchContentAction,
  type DispatchContentActionInput,
  type DispatchContentActionResult,
} from "../actions/registry";
import { applyOperations, type OperationError } from "../operations/apply";
import type { Operation } from "../operations/ops";
import type { Block } from "../schema/blocks";
import { ROOT_BLOCK_ID, type BlockId, type BlockType } from "../schema/ids";
import type { EmailDocument } from "../store/document";
import { expandComponentInstances, getExpandedBlockOrigins, type ExpandedBlockOrigin } from "./expand";
import { COMPONENT_OPERATION_NAMES } from "./ops";
import { COMPONENT_OVERRIDABLE_PROPERTIES, getComponents, getHasComponents } from "./schema";

/*
  Editing an expanded document, stored as components.

  The editor and the MCP outline show a document with every instance
  expanded (expandComponentInstances), so the person and the agents select
  and edit ordinary blocks. An edit made there is written back in the
  stored form:

  - an edit that only changes what an instance may override (words, src,
    alt, href, label and the overridable colors) becomes setInstanceOverride
    on that instance, so the base keeps reaching everything else;
  - any other edit inside one instance (layout, spacing, adding or removing
    a block) becomes ONE replaceSection that detaches the instance and
    applies the edit together: one undo step, and its inverse puts the
    instance back exactly;
  - an edit that does not touch an instance's blocks passes through as it
    is, and so does every edit on a document without components.

  Every translation is checked: the stored result, expanded, must equal the
  expanded result of the original edit, or the next candidate is tried.
*/

const COMPONENT_OPERATION_NAME_SET: ReadonlySet<string> = new Set(COMPONENT_OPERATION_NAMES);

export function isComponentOperationName(name: string): boolean {
  return COMPONENT_OPERATION_NAME_SET.has(name);
}

export type StoredOperationsResult =
  | {
      isOk: true;
      /*
        The operations to persist, in order, against the stored document.
      */
      ops: Operation[];
      /*
        The stored document after them.
      */
      doc: EmailDocument;
    }
  | { isOk: false; errors: OperationError[] };

/*
  Order-insensitive structural equality for JSON-shaped values.
*/
function isDeepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => isDeepEqual(item, right[index]));
  }
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord).filter((key) => leftRecord[key] !== undefined);
  const rightKeys = Object.keys(rightRecord).filter((key) => rightRecord[key] !== undefined);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => isDeepEqual(leftRecord[key], rightRecord[key]));
}

function getChangedIds(before: EmailDocument, after: EmailDocument): BlockId[] {
  const ids = new Set<BlockId>([...Object.keys(before), ...Object.keys(after)]);
  return [...ids].filter((id) => before[id] !== after[id] && !isDeepEqual(before[id], after[id]));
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

/*
  The overrides one changed expanded block amounts to, or null when the
  change is not something an instance may override.
*/
function toOverrideProperties({
  before,
  after,
  base,
}: {
  before: Block | undefined;
  after: Block | undefined;
  base: Block | undefined;
}): Record<string, unknown> | null {
  if (before === undefined || after === undefined || base === undefined) return null;
  if (
    before.type !== after.type ||
    before.parentId !== after.parentId ||
    !isDeepEqual(before.childrenIds, after.childrenIds)
  ) {
    return null;
  }
  const beforeProperties = before.properties as Record<string, unknown>;
  const afterProperties = after.properties as Record<string, unknown>;
  const baseProperties = base.properties as Record<string, unknown>;
  const allowed = COMPONENT_OVERRIDABLE_PROPERTIES[after.type as BlockType] ?? [];
  const properties: Record<string, unknown> = {};
  for (const name of new Set([...Object.keys(beforeProperties), ...Object.keys(afterProperties)])) {
    if (isDeepEqual(beforeProperties[name], afterProperties[name])) continue;
    if (!allowed.includes(name) || afterProperties[name] === undefined) return null;
    /*
      A value equal to the base clears the override, so the base reaches
      this instance again.
    */
    properties[name] = isDeepEqual(afterProperties[name], baseProperties[name]) ? null : afterProperties[name];
  }
  return properties;
}

function tryCandidate({
  storedDoc,
  ops,
  expectedExpanded,
}: {
  storedDoc: EmailDocument;
  ops: Operation[];
  expectedExpanded: EmailDocument;
}): StoredOperationsResult | null {
  const applied = applyOperations(storedDoc, ops);
  if (!applied.isOk) return null;
  const expanded = expandComponentInstances(applied.doc);
  if (getChangedIds(expanded, expectedExpanded).length > 0) return null;
  return { isOk: true, ops, doc: applied.doc };
}

/*
  The stored operations for one operation that was applied to the expanded
  document. `expandedAfter` is that application's result.
*/
export function toStoredOperations({
  storedDoc,
  op,
  expandedAfter,
}: {
  storedDoc: EmailDocument;
  op: Operation;
  expandedAfter: EmailDocument;
}): StoredOperationsResult {
  const passthrough = (): StoredOperationsResult => {
    const applied = applyOperations(storedDoc, [op]);
    return applied.isOk ? { isOk: true, ops: [op], doc: applied.doc } : { isOk: false, errors: applied.errors };
  };
  if (!getHasComponents(storedDoc) || isComponentOperationName(op.name)) return passthrough();

  const expandedBefore = expandComponentInstances(storedDoc);
  const origins = getExpandedBlockOrigins(storedDoc);
  const changedIds = getChangedIds(expandedBefore, expandedAfter);
  const affectedInstanceIds = new Set<BlockId>();
  const outsideIds: BlockId[] = [];
  for (const id of changedIds) {
    const origin = origins.get(id);
    if (origin === undefined || expandedAfter[origin.instanceId] === undefined) {
      /*
        An ordinary block, or a block of an instance the op removed whole
        (removing an instance section is an ordinary stored removal).
      */
      if (origin === undefined) outsideIds.push(id);
      continue;
    }
    affectedInstanceIds.add(origin.instanceId);
  }
  /*
    A block the op ADDED inside an instance has no origin: count its
    instance as affected and the add as part of that instance's change.
  */
  for (const id of [...outsideIds]) {
    const parentId = expandedAfter[id]?.parentId;
    const parentOrigin = parentId === null || parentId === undefined ? undefined : findInstanceOf({ document: expandedAfter, id: parentId, origins });
    if (parentOrigin !== undefined && expandedAfter[parentOrigin.instanceId] !== undefined) {
      affectedInstanceIds.add(parentOrigin.instanceId);
      outsideIds.splice(outsideIds.indexOf(id), 1);
    }
  }
  if (affectedInstanceIds.size === 0) {
    const direct = tryCandidate({ storedDoc, ops: [op], expectedExpanded: expandedAfter });
    return direct ?? passthrough();
  }

  const components = getComponents(storedDoc) ?? {};
  const isOnlyInsideInstances = outsideIds.every((id) => id === ROOT_BLOCK_ID && isDeepEqual(expandedBefore[id], expandedAfter[id]));

  /*
    1. Overrides only.
  */
  if (isOnlyInsideInstances) {
    const overrideOps: Operation[] = [];
    let isOverridable = true;
    for (const id of changedIds) {
      const origin = origins.get(id);
      if (origin === undefined || !affectedInstanceIds.has(origin.instanceId)) {
        isOverridable = false;
        break;
      }
      const properties = toOverrideProperties({
        before: expandedBefore[id],
        after: expandedAfter[id],
        base: components[origin.componentId]?.blocks[origin.childId],
      });
      if (properties === null) {
        isOverridable = false;
        break;
      }
      if (Object.keys(properties).length > 0) {
        overrideOps.push({ name: "setInstanceOverride", blockId: origin.instanceId, childId: origin.childId, properties });
      }
    }
    if (isOverridable && overrideOps.length > 0) {
      const result = tryCandidate({ storedDoc, ops: overrideOps, expectedExpanded: expandedAfter });
      if (result !== null) return result;
    }
  }

  /*
    2. One instance changed in a way it cannot override: detach it and
    apply the edit as one replaceSection.
  */
  if (isOnlyInsideInstances && affectedInstanceIds.size === 1) {
    const instanceId = [...affectedInstanceIds][0]!;
    const subtree = getSubtree(expandedAfter, instanceId);
    const result = tryCandidate({
      storedDoc,
      ops: [
        {
          name: "replaceSection",
          section: structuredClone(subtree[0]!),
          children: structuredClone(subtree.slice(1)),
        },
      ],
      expectedExpanded: expandedAfter,
    });
    if (result !== null) return result;
  }

  /*
    3. Anything wider: detach every instance it touches, then the edit.
  */
  const rootOrder = storedDoc[ROOT_BLOCK_ID]?.childrenIds ?? [];
  const detachOps: Operation[] = rootOrder
    .filter((id) => affectedInstanceIds.has(id))
    .map((blockId) => ({ name: "detachInstance", blockId }));
  const result = tryCandidate({ storedDoc, ops: [...detachOps, op], expectedExpanded: expandedAfter });
  if (result !== null) return result;
  const applied = applyOperations(storedDoc, [...detachOps, op]);
  return applied.isOk
    ? { isOk: true, ops: [...detachOps, op], doc: applied.doc }
    : { isOk: false, errors: applied.errors };
}

function findInstanceOf({
  document,
  id,
  origins,
}: {
  document: EmailDocument;
  id: BlockId;
  origins: ReadonlyMap<BlockId, ExpandedBlockOrigin>;
}): ExpandedBlockOrigin | undefined {
  let current: BlockId | null | undefined = id;
  while (current !== null && current !== undefined) {
    const origin = origins.get(current);
    if (origin !== undefined) return origin;
    current = document[current]?.parentId;
  }
  return undefined;
}

/*
  dispatchContentAction for a STORED document that may hold components.

  The action runs against the expanded document (what the editor and the
  outline show), and its operation is translated back with
  toStoredOperations. Component operations run against the stored
  document as they are. A document without components takes exactly the
  plain dispatch path: `ops` is `[op]` and `storedDoc` is `doc`.
*/
export type DispatchStoredContentActionResult =
  | (Extract<DispatchContentActionResult, { isOk: true }> & {
      /*
        The operations to persist against the stored document, in order.
      */
      ops: Operation[];
      storedDoc: EmailDocument;
    })
  | Extract<DispatchContentActionResult, { isOk: false }>;

export function dispatchStoredContentAction({
  registry,
  doc: storedDoc,
  name,
  input,
  context,
}: DispatchContentActionInput): DispatchStoredContentActionResult {
  const hasComponents = getHasComponents(storedDoc);
  const isOnStored = !hasComponents || isComponentOperationName(name);
  const target = isOnStored ? storedDoc : expandComponentInstances(storedDoc);
  const result = dispatchContentAction({ registry, doc: target, name, input, context });
  if (!result.isOk) {
    /*
      An ordinary edit aimed at a component's own block (the markup edit
      script can name them) only exists in the stored document.
    */
    if (!isOnStored) {
      const onStored = dispatchContentAction({ registry, doc: storedDoc, name, input, context });
      if (onStored.isOk) return { ...onStored, ops: [onStored.op], storedDoc: onStored.doc, doc: expandComponentInstances(onStored.doc) };
    }
    return result;
  }
  if (isOnStored) {
    return { ...result, ops: [result.op], storedDoc: result.doc, doc: expandComponentInstances(result.doc) };
  }
  const translated = toStoredOperations({ storedDoc, op: result.op, expandedAfter: result.doc });
  if (!translated.isOk) {
    return { isOk: false, failureKind: classifyActionErrors(translated.errors), errors: translated.errors };
  }
  return {
    ...result,
    ops: translated.ops,
    storedDoc: translated.doc,
    doc: expandComponentInstances(translated.doc),
  };
}
