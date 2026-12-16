import { blockSchema, type Block } from "../schema/blocks";
import { ROOT_BLOCK_ID, type BlockId, type BlockType } from "../schema/ids";
import type { EmailDocument } from "../store/document";
import { checkDocumentIntegrity, type IntegrityError } from "../store/integrity";
import {
  COMPONENT_OVERRIDABLE_PROPERTIES,
  getComponentInstance,
  getComponents,
  getHasComponents,
  type ComponentDefinition,
  type ComponentInstance,
} from "./schema";

/*
  Component rules a per-block schema cannot see. Runs only on documents
  that use components, so every other document is checked exactly as
  before.

  - every instance names a defined component and has no children;
  - every definition is a closed, well-nested section subtree whose ids
    stay out of the document's own ids;
  - every override names a child of its definition, a property that type
    may override, and leaves that child a valid block.
*/

/*
  A definition read as a one-section document, so the ordinary structural
  checker can judge it.
*/
function toDefinitionDocument(definition: ComponentDefinition): EmailDocument {
  return {
    [ROOT_BLOCK_ID]: {
      id: ROOT_BLOCK_ID,
      type: "root",
      parentId: null,
      childrenIds: [definition.rootId],
      properties: {},
    },
    ...definition.blocks,
  };
}

function checkDefinition({
  componentId,
  definition,
  document,
}: {
  componentId: string;
  definition: ComponentDefinition;
  document: EmailDocument;
}): IntegrityError[] {
  const errors: IntegrityError[] = [];
  const rootBlock = definition.blocks[definition.rootId];
  if (rootBlock?.type !== "section") {
    return [
      {
        code: "invalid_component",
        message: `Component "${componentId}" has no section "${definition.rootId}" at its root.`,
      },
    ];
  }
  for (const error of checkDocumentIntegrity(toDefinitionDocument(definition)).errors) {
    errors.push({ ...error, code: "invalid_component", message: `Component "${componentId}": ${error.message}` });
  }
  for (const id of Object.keys(definition.blocks)) {
    if (document[id] !== undefined) {
      errors.push({
        code: "invalid_component",
        message: `Component "${componentId}" uses the id "${id}", which a block in the email already has.`,
        blockId: id,
      });
    }
  }
  return errors;
}

export function checkInstanceOverrides({
  instanceId,
  instance,
  definition,
}: {
  instanceId: BlockId;
  instance: ComponentInstance;
  definition: ComponentDefinition;
}): IntegrityError[] {
  const errors: IntegrityError[] = [];
  for (const [childId, properties] of Object.entries(instance.overrides)) {
    const child = definition.blocks[childId];
    if (child === undefined) {
      errors.push({
        code: "invalid_override",
        message: `Instance "${instanceId}" overrides "${childId}", which component "${instance.componentId}" does not have. Unset that override or detach the instance first.`,
        blockId: instanceId,
        relatedBlockId: childId,
      });
      continue;
    }
    const allowed = COMPONENT_OVERRIDABLE_PROPERTIES[child.type as BlockType] ?? [];
    const disallowed = Object.keys(properties).filter((name) => !allowed.includes(name));
    if (disallowed.length > 0) {
      errors.push({
        code: "invalid_override",
        message: `Instance "${instanceId}" cannot override ${disallowed.join(", ")} on its ${child.type} "${childId}". ${
          allowed.length === 0 ? `A ${child.type} has no overridable properties` : `Overridable: ${allowed.join(", ")}`
        }; change the component or detach the instance for anything else.`,
        blockId: instanceId,
        relatedBlockId: childId,
      });
      continue;
    }
    const merged = { ...child, properties: { ...(child.properties as Record<string, unknown>), ...properties } };
    const parsed = blockSchema.safeParse(merged);
    if (!parsed.success) {
      errors.push({
        code: "invalid_override",
        message: `Instance "${instanceId}" override on "${childId}" is invalid: ${parsed.error.issues
          .map((issue) => `${issue.path.map(String).join(".")}: ${issue.message}`)
          .join("; ")}`,
        blockId: instanceId,
        relatedBlockId: childId,
      });
    }
  }
  return errors;
}

export function checkComponentIntegrity(document: EmailDocument): IntegrityError[] {
  if (!getHasComponents(document)) return [];
  const errors: IntegrityError[] = [];
  const components = getComponents(document) ?? {};
  for (const [componentId, definition] of Object.entries(components)) {
    errors.push(...checkDefinition({ componentId, definition, document }));
  }
  for (const block of Object.values(document) as Block[]) {
    const instance = getComponentInstance(block);
    if (instance === undefined) continue;
    if (block.childrenIds.length > 0) {
      errors.push({
        code: "instance_has_children",
        message: `Section "${block.id}" is an instance of "${instance.componentId}" and cannot hold blocks of its own. Detach it first, or change the component.`,
        blockId: block.id,
      });
    }
    const definition = components[instance.componentId];
    if (definition === undefined) {
      errors.push({
        code: "component_not_found",
        message: `Section "${block.id}" is an instance of "${instance.componentId}", which is not defined.`,
        blockId: block.id,
      });
      continue;
    }
    errors.push(...checkInstanceOverrides({ instanceId: block.id, instance, definition }));
  }
  return errors;
}
