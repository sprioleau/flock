"use client";

import { createContext, useContext } from "react";
import type { Id } from "@convex/_generated/dataModel";
import type { FlowActionName, FlowGraph } from "@flock/flows";

/*
  What every node component needs from the editor: the current graph, the
  one dispatch path into @flock/flows and the run and lightbox controls.
*/
export type FlowEditorContextValue = {
  flowId: Id<"flows">;
  sessionId: string | null;
  graph: FlowGraph;
  dispatch: (args: { name: FlowActionName; input: unknown }) => Promise<boolean>;
  runNode: (nodeId: string) => Promise<void>;
  runningNodeIds: ReadonlySet<string>;
  queuedNodeIds: ReadonlySet<string>;
  isRunInProgress: boolean;
  openLightbox: (args: { imageUrl: string; title: string }) => void;
  isDebugEnabled: boolean;
};

export const FlowEditorContext = createContext<FlowEditorContextValue | null>(null);

export function useFlowEditor(): FlowEditorContextValue {
  const value = useContext(FlowEditorContext);
  if (value === null) {
    throw new Error("useFlowEditor must be used inside FlowEditorContext");
  }
  return value;
}
