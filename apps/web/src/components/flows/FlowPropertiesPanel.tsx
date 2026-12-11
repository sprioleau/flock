"use client";

import { CheckIcon, CopyIcon, LoaderCircleIcon, PlayIcon, Trash2Icon, XIcon } from "lucide-react";
import { useState } from "react";
import {
  estimatePlanCost,
  estimateRunCount,
  findNode,
  FLOW_NODE_SPECS,
  getIncomingEdges,
  getNodeOutputItems,
  getNodePorts,
  isRunnableNode,
  MAX_RUNS_PER_NODE,
  planRun,
  type FlowNode,
} from "@flock/flows";
import { Button } from "@/components/ui/button";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ComposeLivePreview } from "./ComposePreview";
import { ComposeSettings, OutputNameField, OutputResult, ResizeSettings } from "./FlowEditNodes";
import { useFlowEditor } from "./flow-editor-context";
import { TextItems, VariableEditor, WireListControls } from "./FlowListParts";
import { isBypassableNode, PORT_COLOR_VARIABLE } from "./FlowNodeCard";
import {
  BrandSummary,
  describeSource,
  GeneratedImage,
  ImageSourceEditor,
  ListCountField,
  RouterRows,
  RunDebugPanel,
  VariationsField,
} from "./FlowNodes";
import { GeneratedImageHistory } from "./FlowRunHistory";
import { FlowTextField } from "./FlowTextField";
import { FLOW_TOOLTIP_DELAY_MS } from "./flow-tooltip";

/*
  The right-hand properties panel for the selected node. Room to read and
  write long copy in context, every result with a copy button, the switches
  for lists arriving on each wire and what a run will cost before it runs.
  Every field writes through the same actions as the card on the canvas.
*/
export function FlowPropertiesPanel({ node, onClose }: { node: FlowNode; onClose: () => void }) {
  const { graph, dispatch, runNode, runningNodeIds, isRunInProgress, isDebugEnabled, flowId } = useFlowEditor();
  const spec = FLOW_NODE_SPECS[node.kind];
  const isRunnable = isRunnableNode({ graph, nodeId: node.id });
  const isRunning = runningNodeIds.has(node.id);
  const outputType =
    getNodePorts({ graph, node, direction: "output" })[0]?.type ??
    getNodePorts({ graph, node, direction: "input" })[0]?.type ??
    "text";
  const accent = PORT_COLOR_VARIABLE[outputType];
  const runs = estimateRunCount({ graph, nodeId: node.id });
  const isOverLimit = runs > MAX_RUNS_PER_NODE;

  return (
    <aside
      aria-label={`${spec.label} node properties`}
      className="flex w-96 shrink-0 flex-col border-l bg-card"
      data-testid="flow-properties-panel"
    >
      <header className="flex h-14 items-center gap-2 border-b px-4">
        <span className="size-2.5 rounded-full" style={{ background: accent }} aria-hidden="true" />
        <h2 className="flex-1 truncate text-sm font-medium">{node.title ?? spec.label}</h2>
        {isRunnable && (
          <Button size="sm" onClick={() => void runNode(node.id)} disabled={isRunInProgress || isOverLimit}>
            {isRunning ? <LoaderCircleIcon className="animate-spin" /> : <PlayIcon />}
            Run to here
          </Button>
        )}
        <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label="Delete node" side="bottom">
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
        <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label="Close panel" side="bottom">
          <Button variant="ghost" size="icon-sm" aria-label="Close properties" onClick={onClose}>
            <XIcon />
          </Button>
        </IconButtonTooltip>
      </header>
      <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-4">
        <p className="text-xs text-muted-foreground">{spec.description}</p>
        <NodeNameField key={node.title ?? ""} node={node} />
        {isBypassableNode(node) && <BypassField node={node} />}
        {node.kind === "text" && <TextProperties node={node} />}
        {node.kind === "prompt" && <PromptProperties node={node} />}
        {node.kind === "image" && <ImageSourceEditor node={node} />}
        {node.kind === "generate" && (
          <>
            <VariationsField node={node} />
            <WireListControls node={node} />
            <GeneratedImage node={node} isLarge />
            <GeneratedImageHistory node={node} />
          </>
        )}
        {node.kind === "brand" && <BrandSummary />}
        {node.kind === "router" && <RouterRows node={node} />}
        {node.kind === "resize" && (
          <>
            <ResizeSettings node={node} />
            <GeneratedImage node={node} isLarge emptyHint="Wire an image in to crop it to an email size." />
          </>
        )}
        {node.kind === "compose" && (
          <>
            <ComposeSettings node={node} />
            <WireListControls node={node} />
            <ComposeLivePreview node={node} />
            <p className="text-xs font-medium text-muted-foreground">Last applied</p>
            <GeneratedImage
              node={node}
              isLarge
              emptyHint="Wire an image in. Add a Logo image or Brand for the logo and Headline for a line of copy."
            />
          </>
        )}
        {node.kind === "output" && (
          <>
            <OutputNameField key={node.data.name ?? ""} node={node} />
            <OutputResult node={node} />
          </>
        )}
        <WiredInputs node={node} />
        {isRunnable && <RunCost node={node} />}
        {isDebugEnabled && isBypassableNode(node) && (
          <RunDebugPanel flowId={flowId} nodeId={node.id} />
        )}
      </div>
    </aside>
  );
}

/*
  The name shown on the card in place of the kind. Empty goes back to the
  kind's name.
*/
function NodeNameField({ node }: { node: FlowNode }) {
  const { dispatch } = useFlowEditor();
  const [draft, setDraft] = useState(node.title ?? "");
  return (
    <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
      Name
      <Input
        className="h-8 text-sm text-foreground"
        placeholder={FLOW_NODE_SPECS[node.kind].label}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft.trim() !== (node.title ?? "")) {
            void dispatch({ name: "renameNode", input: { id: node.id, title: draft } });
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

function BypassField({ node }: { node: FlowNode }) {
  const { dispatch } = useFlowEditor();
  const isBypassed = node.isBypassed === true;
  return (
    <label className="flex items-start justify-between gap-3 rounded-md border px-3 py-2.5">
      <span className="flex flex-col gap-0.5">
        <span className="text-sm">Bypass</span>
        <span className="text-xs text-muted-foreground">
          Skip this step and pass its input straight through. Press B on the canvas.
        </span>
      </span>
      <Switch
        checked={isBypassed}
        onCheckedChange={(checked) => void dispatch({ name: "setBypass", input: { id: node.id, isBypassed: checked } })}
        aria-label="Bypass this step"
      />
    </label>
  );
}

function TextProperties({ node }: { node: FlowNode }) {
  const { graph } = useFlowEditor();
  const items = getNodeOutputItems({ graph, node });
  return (
    <>
      <FlowTextField node={node} className="min-h-48 resize-y" />
      <VariableEditor node={node} />
      {items !== undefined && items.length > 1 && (
        <section className="flex flex-col gap-1.5" aria-label="Versions">
          <span className="text-xs text-muted-foreground">{items.length} versions go out on this wire</span>
          <TextItems items={items} />
        </section>
      )}
    </>
  );
}

function PromptProperties({ node }: { node: FlowNode }) {
  const { graph } = useFlowEditor();
  const items = getNodeOutputItems({ graph, node });
  return (
    <>
      <FlowTextField node={node} className="min-h-48 resize-y" />
      <VariableEditor node={node} />
      <ListCountField node={node} />
      <WireListControls node={node} />
      <section className="flex flex-col gap-1.5" aria-label="Output">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>{items === undefined || items.length === 1 ? "Output" : `Output · ${items.length} items`}</span>
          {items === undefined ? (
            <span>None yet</span>
          ) : (
            <CopyButton text={items.map((item) => item.value).join("\n\n")} label={items.length > 1 ? "Copy all" : "Copy"} />
          )}
        </div>
        {items !== undefined && <TextItems items={items} testId="flow-panel-output" />}
      </section>
    </>
  );
}

/*
  What pressing Run to here will do and cost, with the multiplication when
  this step runs more than once.
*/
function RunCost({ node }: { node: FlowNode }) {
  const { graph } = useFlowEditor();
  let plan: string[];
  try {
    plan = planRun({ graph, nodeId: node.id });
  } catch {
    return null;
  }
  const estimate = estimatePlanCost({ graph, plan });
  const line = estimate.lines.find((candidate) => candidate.nodeId === node.id);
  if (line === undefined) {
    return null;
  }
  const math = line.factors.length > 1 ? `${line.factors.join(" × ")} = ` : "";
  const isOverLimit = line.runs > MAX_RUNS_PER_NODE;
  return (
    <section className="flex flex-col gap-1 rounded-lg border p-3 text-xs" aria-label="Cost" data-testid="flow-panel-cost">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-muted-foreground">This step</span>
        <span className={isOverLimit ? "font-medium text-destructive" : "font-medium tabular-nums"}>
          {math}
          {line.runs} run{line.runs === 1 ? "" : "s"} · {line.credits} credit{line.credits === 1 ? "" : "s"}
        </span>
      </div>
      {plan.length > 1 && (
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-muted-foreground">With the steps before it</span>
          <span className="tabular-nums">
            {estimate.totalRuns} runs · {estimate.totalCredits} credits
          </span>
        </div>
      )}
      {isOverLimit && (
        <p className="text-destructive">
          {line.runs} runs is over the limit of {MAX_RUNS_PER_NODE}. Switch items off or remove a value.
        </p>
      )}
    </section>
  );
}

function WiredInputs({ node }: { node: FlowNode }) {
  const { graph } = useFlowEditor();
  const ports = getNodePorts({ graph, node, direction: "input" });
  if (ports.length === 0 || node.kind === "router") {
    return null;
  }
  const incoming = getIncomingEdges({ graph, nodeId: node.id });
  return (
    <section className="flex flex-col gap-1.5" aria-label="Inputs">
      <span className="text-xs text-muted-foreground">Inputs</span>
      <ul className="divide-y rounded-md border text-sm">
        {ports.map((port) => {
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
              <span className="w-20 shrink-0 font-mono text-2xs tracking-wide uppercase" style={{ color: PORT_COLOR_VARIABLE[port.type] }}>
                {port.label}
              </span>
              <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                {sources.length === 0
                  ? port.isMulti
                    ? "Nothing yet. You can connect several."
                    : "Nothing yet"
                  : sources.map((source) => describeSource(source)).join(" · ")}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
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
      {isCopied ? "Copied" : label}
    </Button>
  );
}
