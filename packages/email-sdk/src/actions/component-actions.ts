import {
  createComponentOperationSchema,
  defineComponentOperationSchema,
  detachInstanceOperationSchema,
  dissolveComponentOperationSchema,
  placeInstanceOperationSchema,
  replaceSectionOperationSchema,
  setInstanceOverrideOperationSchema,
} from "../components/ops";
import { applyOperation } from "../operations/apply";
import type { Operation } from "../operations/ops";
import { defineEmailAction, type AnyEmailAction } from "./define";

/*
  Content actions for the component operations (FLOCK_COMPONENT_INSTANCES).

  Deliberately NOT registered in emailActionRegistry: every registered
  content action becomes an agent tool and is listed in MCP descriptions,
  and component instances stay behind their flag. dispatchContentAction
  falls back to this map, so an edit script's component operations still
  dispatch through the same store, history and Convex path as any other.
*/
const COMPONENT_OPERATION_SCHEMAS = [
  createComponentOperationSchema,
  dissolveComponentOperationSchema,
  defineComponentOperationSchema,
  placeInstanceOperationSchema,
  setInstanceOverrideOperationSchema,
  detachInstanceOperationSchema,
  replaceSectionOperationSchema,
] as const;

export const componentEmailActions: readonly AnyEmailAction[] = COMPONENT_OPERATION_SCHEMAS.map(
  (schema) =>
    defineEmailAction({
      name: (schema.shape.name as { value: string }).value,
      description: schema.description ?? "",
      kind: "content",
      schema,
      readOnly: false,
      parallelSafe: false,
      needsApproval: false,
      run: (doc, op) => applyOperation(doc, op as Operation),
    }) as AnyEmailAction,
);

export const COMPONENT_ACTIONS_BY_NAME: ReadonlyMap<string, AnyEmailAction> = new Map(
  componentEmailActions.map((action) => [action.name, action]),
);
