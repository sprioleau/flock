"use client";

import { CheckIcon, CopyIcon, LoaderCircleIcon, PlayIcon, Trash2Icon, XIcon } from "lucide-react";
import { useState } from "react";
import {
  FLOW_NODE_SPECS,
  FLOW_RUN_CREDIT_COST,
  findNode,
  getIncomingEdges,
  isRunnableNode,
  isSourceNode,
  type FlowNode,
} from "@flock/flows";
import { Button } from "@/components/ui/button";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { useFlowEditor } from "./flow-editor-context";
import { PORT_COLOR_VARIABLE } from "./FlowNodeCard";
import { BrandSummary, GeneratedImage, ImageSourceEditor, RunDebugPanel } from "./FlowNodes";
import { FlowTextField } from "./FlowTextField";

/*
  The right-hand properties panel for the selected node. Room to read and
  write long copy in context, the full output with a copy button, what is
  wired in and what a run will cost. Every field writes through the same
  actions as the card on the canvas.
*/
export function FlowPropertiesPanel({ node, onClose }: { node: FlowNode; onClose: () => void }) {
  const { graph, dispatch, runNode, runningNodeIds, isRunInProgress, isDebugEnabled, flowId } = useFlowEditor();
  const spec = FLOW_NODE_SPECS[node.kind];
  const isRunnable = isRunnableNode({ graph, nodeId: node.id });
  const isRunning = runningNodeIds.has(node.id);
  const accent = PORT_COLOR_VARIABLE[spec.outputs[0]?.type ?? "text"];

  return (
    <aside
      aria-label={`${spec.label} node properties`}
      className="flex w-96 shrink-0 flex-col border-l bg-card"
      data-testid="flow-properties-panel"
    >
      <header className="flex h-14 items-center gap-2 border-b px-4">
        <span className="size-2.5 rounded-full" style={{ background: accent }} aria-hidden="true" />
        <h2 className="flex-1 text-sm font-medium">{spec.label}</h2>
        {isRunnable && (
          <Button size="sm" onClick={() => void runNode(node.id)} disabled={isRunInProgress}>
            {isRunning ? <LoaderCircleIcon className="animate-spin" /> : <PlayIcon />}
            Run to here
          </Button>
        )}
        <IconButtonTooltip label="Delete node" side="bottom">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Delete node"
            disabled={isRunning}
            onClick={() => {
              void dispatch({ name: "removeNodes", input: { ids: [node.id] } });
              onClose();
            }}
          >
            <Trash2Icon />
          </Button>
        </IconButtonTooltip>
        <IconButtonTooltip label="Close panel" side="bottom">
          <Button variant="ghost" size="icon-sm" aria-label="Close properties" onClick={onClose}>
            <XIcon />
          </Button>
        </IconButtonTooltip>
      </header>
      <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-4">
        <p className="text-xs text-muted-foreground">{spec.description}</p>
        {node.kind === "text" && <TextProperties node={node} />}
        {node.kind === "image" &&
          (isSourceNode({ graph, nodeId: node.id }) ? <ImageSourceEditor node={node} /> : <GeneratedImage node={node} />)}
        {node.kind === "brand" && <BrandSummary />}
        <WiredInputs node={node} />
        {isRunnable && (
          <p className="text-xs text-muted-foreground">
            Run to here runs every step from the start of the flow down to this node. This step costs{" "}
            {FLOW_RUN_CREDIT_COST[node.kind]} credit{FLOW_RUN_CREDIT_COST[node.kind] === 1 ? "" : "s"}; text steps cost{" "}
            {FLOW_RUN_CREDIT_COST.text}.
          </p>
        )}
        {isDebugEnabled && node.kind !== "brand" && !isSourceNode({ graph, nodeId: node.id }) && (
          <RunDebugPanel flowId={flowId} nodeId={node.id} />
        )}
      </div>
    </aside>
  );
}

function TextProperties({ node }: { node: FlowNode }) {
  const { graph } = useFlowEditor();
  const isSource = isSourceNode({ graph, nodeId: node.id });
  const outputText = node.output?.text;
  return (
    <>
      <FlowTextField node={node} className="min-h-48 resize-y" />
      {!isSource && (
        <section className="flex flex-col gap-1.5" aria-label="Output">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">Output</span>
            {outputText !== undefined && <CopyButton text={outputText} />}
          </div>
          <div
            className="min-h-24 rounded-md border border-dashed px-3 py-2.5 text-sm whitespace-pre-wrap select-text"
            data-testid="flow-panel-output"
          >
            {outputText ?? <span className="text-muted-foreground">Run this node to see its copy here.</span>}
          </div>
        </section>
      )}
    </>
  );
}

function WiredInputs({ node }: { node: FlowNode }) {
  const { graph } = useFlowEditor();
  const spec = FLOW_NODE_SPECS[node.kind];
  if (spec.inputs.length === 0) {
    return null;
  }
  const incoming = getIncomingEdges({ graph, nodeId: node.id });
  return (
    <section className="flex flex-col gap-1.5" aria-label="Inputs">
      <span className="text-xs text-muted-foreground">Inputs</span>
      <ul className="divide-y rounded-md border text-sm">
        {spec.inputs.map((port) => {
          const sources = incoming
            .filter((edge) => edge.targetHandle === port.id)
            .map((edge) => findNode({ graph, nodeId: edge.source }))
            .filter((source) => source !== undefined);
          return (
            <li key={port.id} className="flex items-start gap-2 px-3 py-2">
              <span
                className="mt-1.5 size-2 shrink-0 rounded-full border-2"
                style={{ borderColor: PORT_COLOR_VARIABLE[port.type] }}
                aria-hidden="true"
              />
              <span className="w-16 shrink-0 font-mono text-[11px] tracking-wide uppercase" style={{ color: PORT_COLOR_VARIABLE[port.type] }}>
                {port.label}
              </span>
              <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                {sources.length === 0
                  ? port.isMulti
                    ? "Nothing yet. You can connect several."
                    : "Nothing yet"
                  : sources.map((source) => describeNode(source)).join(" · ")}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function describeNode(node: FlowNode): string {
  const label = FLOW_NODE_SPECS[node.kind].label;
  if (node.kind === "text") {
    const preview = (node.output?.text ?? node.data.text).trim();
    return preview.length === 0 ? label : `${label}: ${preview.slice(0, 40)}${preview.length > 40 ? "…" : ""}`;
  }
  if (node.kind === "image" && node.data.source.kind === "asset") {
    return `${label}: ${node.data.source.name ?? "library image"}`;
  }
  return label;
}

function CopyButton({ text }: { text: string }) {
  const [isCopied, setIsCopied] = useState(false);
  return (
    <Button
      variant="ghost"
      size="xs"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setIsCopied(true);
          setTimeout(() => setIsCopied(false), 1500);
        });
      }}
    >
      {isCopied ? <CheckIcon /> : <CopyIcon />}
      {isCopied ? "Copied" : "Copy"}
    </Button>
  );
}
