"use client";

import { XIcon } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import {
  estimateEdgeItemCount,
  findNode,
  findVariableNames,
  FLOW_NODE_SPECS,
  getIncomingEdges,
  getEdgeItems,
  getSwitchedOffPositions,
  getWireMode,
  isWireModeChangeable,
  MAX_VARIABLE_VALUES,
  resolveEdgeOrigin,
  type FlowEdge,
  type FlowItem,
  type FlowNode,
  type FlowWireSettings,
  describeItem,
} from "@flock/flows";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { useFlowEditor } from "./flow-editor-context";
import { PORT_COLOR_VARIABLE } from "./FlowNodeCard";

/*
  The pieces that make lists and variables visible: value chips for
  {variables}, switches for the items arriving on a wire and the results of
  a node that ran several times. Shared by the canvas cards and the
  properties panel.
*/

/*
  One row of value chips per {name} in the text. Typing a value and
  pressing Enter adds it; each value makes one more version.
*/
export function VariableEditor({ node }: { node: FlowNode }) {
  const { updateNodeData } = useFlowEditor();
  const text = node.kind === "text" ? node.data.text : node.kind === "prompt" ? node.data.instruction : "";
  const variables = node.kind === "text" || node.kind === "prompt" ? (node.data.variables ?? {}) : {};
  const names = findVariableNames(text);
  if (names.length === 0) {
    return null;
  }

  function setValues(name: string, values: string[]) {
    void updateNodeData({ nodeId: node.id, patch: { variables: { ...variables, [name]: values } } });
  }

  return (
    <div className="nodrag flex flex-col gap-2" data-testid={`flow-variables-${node.id}`}>
      {names.map((name) => (
        <VariableRow key={name} name={name} values={variables[name] ?? []} onChange={(values) => setValues(name, values)} />
      ))}
    </div>
  );
}

function VariableRow({ name, values, onChange }: { name: string; values: string[]; onChange: (values: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const isFull = values.length >= MAX_VARIABLE_VALUES;

  function add() {
    const value = draft.trim();
    if (value.length === 0 || isFull || values.includes(value)) {
      return;
    }
    onChange([...values, value]);
    setDraft("");
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      add();
    }
    if (event.key === "Backspace" && draft.length === 0 && values.length > 0) {
      onChange(values.slice(0, -1));
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <span className="flex items-center justify-between text-xs">
        <span className="font-mono font-medium" style={{ color: PORT_COLOR_VARIABLE.text }}>
          {`{${name}}`}
        </span>
        <span className="text-muted-foreground">
          {values.length === 0 ? "Add values" : `${values.length} value${values.length === 1 ? "" : "s"}`}
        </span>
      </span>
      <div className="flex flex-wrap items-center gap-1 rounded-md border px-1.5 py-1 focus-within:border-ring">
        {values.map((value) => (
          <span key={value} className="inline-flex h-6 items-center gap-0.5 rounded-full bg-muted pr-0.5 pl-2 text-xs">
            {value}
            <button
              type="button"
              className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground"
              aria-label={`Remove ${value}`}
              onClick={() => onChange(values.filter((other) => other !== value))}
            >
              <XIcon className="size-3" />
            </button>
          </span>
        ))}
        {!isFull && (
          <input
            className="h-6 min-w-20 flex-1 bg-transparent px-1 text-xs outline-none placeholder:text-muted-foreground"
            placeholder="+ value"
            aria-label={`Add a value for ${name}`}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={add}
          />
        )}
      </div>
    </div>
  );
}

/*
  The kind of node a wire's items come from, looked up through any Router
  on the way, since a Router only passes them along.
*/
function sourceLabel({ graph, edge }: { graph: ReturnType<typeof useFlowEditor>["graph"]; edge: FlowEdge }): string {
  const origin = resolveEdgeOrigin({ graph, edge });
  const node = origin === undefined ? undefined : findNode({ graph, nodeId: origin.source });
  return node === undefined ? "Input" : FLOW_NODE_SPECS[node.kind].label;
}

/*
  The items a wire carries, named by what made them when the source has
  run, or numbered when it hasn't yet.
*/
function wireItemLabels({ graph, edge }: { graph: ReturnType<typeof useFlowEditor>["graph"]; edge: FlowEdge }): string[] {
  const count = estimateEdgeItemCount({ graph, edge });
  const items: FlowItem[] = getEdgeItems({ graph, edge }) ?? [];
  return Array.from({ length: Math.max(count, items.length) }, (_unused, index) => {
    const item = items[index];
    if (item === undefined) {
      return `Item ${index + 1}`;
    }
    return item.label ?? describeItem({ item, portType: edge.portType, position: index });
  });
}

/*
  For each wire that brings a list: a switch per item and, on inputs that
  take several wires, whether the list runs once per item or all together.
  Switching an item off removes its run.
*/
export function WireListControls({ node, isCompact = false }: { node: FlowNode; isCompact?: boolean }) {
  const { graph, updateNodeData } = useFlowEditor();
  if (node.kind !== "prompt" && node.kind !== "generate") {
    return null;
  }
  const wires: FlowWireSettings = node.data.wires ?? {};
  const listEdges = getIncomingEdges({ graph, nodeId: node.id }).filter(
    (edge) => edge.portType !== "brand" && estimateEdgeItemCount({ graph, edge }) > 1,
  );
  if (listEdges.length === 0) {
    return null;
  }

  function setWire(edgeId: string, patch: FlowWireSettings[string]) {
    void updateNodeData({ nodeId: node.id, patch: { wires: { ...wires, [edgeId]: { ...wires[edgeId], ...patch } } } });
  }

  return (
    <div className="nodrag nowheel flex flex-col gap-3">
      {listEdges.map((edge) => {
        const labels = wireItemLabels({ graph, edge });
        const off = new Set(getSwitchedOffPositions({ node, edgeId: edge.id }));
        const onCount = labels.filter((_label, index) => !off.has(index)).length;
        const mode = getWireMode({ graph, node, edge });
        const fromLabel = sourceLabel({ graph, edge });
        return (
          <section key={edge.id} className="flex flex-col gap-1.5" aria-label={`Items from ${fromLabel}`}>
            <div className="flex items-center gap-2 text-xs">
              <span className="font-medium" style={{ color: PORT_COLOR_VARIABLE[edge.portType] }}>
                Use items from {fromLabel}
              </span>
              <Badge variant="outline" className="ml-auto tabular-nums">
                {onCount} of {labels.length} on
              </Badge>
            </div>
            {!isCompact && isWireModeChangeable({ graph, node, edge }) && (
              <ToggleGroup
                variant="outline"
                size="sm"
                value={[mode]}
                onValueChange={(values) => {
                  const next = values[0];
                  if (next === "each" || next === "together") {
                    setWire(edge.id, { mode: next });
                  }
                }}
                aria-label="How this list runs"
              >
                <ToggleGroupItem value="each">One run each</ToggleGroupItem>
                <ToggleGroupItem value="together">All in one run</ToggleGroupItem>
              </ToggleGroup>
            )}
            <ul className={cn("flex flex-col gap-1", isCompact && "max-h-40 overflow-y-auto")}>
              {labels.map((label, index) => {
                const isOn = !off.has(index);
                return (
                  <li key={index}>
                    <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-0.5 text-xs hover:bg-muted/60">
                      <Switch
                        size="sm"
                        checked={isOn}
                        onCheckedChange={(isChecked) => {
                          const nextOff = new Set(off);
                          if (isChecked) {
                            nextOff.delete(index);
                          } else {
                            nextOff.add(index);
                          }
                          setWire(edge.id, { off: [...nextOff].sort((left, right) => left - right) });
                        }}
                        aria-label={`Use ${label}`}
                      />
                      <span className={cn("truncate", !isOn && "text-muted-foreground line-through")}>{label}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/*
  A list of copy results, each with what made it.
*/
export function TextItems({ items, testId }: { items: FlowItem[]; testId?: string }) {
  if (items.length === 1 && items[0]?.label === undefined) {
    return (
      <div className="nowheel max-h-56 overflow-y-auto rounded-md border px-2.5 py-2 text-sm whitespace-pre-wrap select-text" data-testid={testId}>
        {items[0]?.value}
      </div>
    );
  }
  return (
    <ol className="nowheel flex max-h-72 flex-col divide-y overflow-y-auto rounded-md border text-sm select-text" data-testid={testId}>
      {items.map((item, index) => (
        <li key={index} className="flex flex-col gap-0.5 px-2.5 py-2">
          <span className="font-mono text-[10px] text-muted-foreground">{item.label ?? `${index + 1}`}</span>
          <span className="whitespace-pre-wrap">{item.value}</span>
        </li>
      ))}
    </ol>
  );
}

/*
  Every image a node made, in a grid, each labelled with what made it.
  Clicking one opens it full size.
*/
export function ImageItems({ items, testId, isLarge = false }: { items: FlowItem[]; testId?: string; isLarge?: boolean }) {
  const { openLightbox } = useFlowEditor();
  if (items.length === 1) {
    const item = items[0] as FlowItem;
    return (
      <button
        type="button"
        className="nodrag block w-full cursor-zoom-in overflow-hidden rounded-md border bg-muted"
        onClick={() => openLightbox({ imageUrl: item.value, title: item.label ?? "Generated image" })}
        aria-label="Open generated image full size"
        data-testid={testId}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={item.value} alt={item.label ?? "Generated image"} className="max-h-60 w-full object-contain" draggable={false} />
      </button>
    );
  }
  return (
    <ul className={cn("grid gap-1.5", isLarge ? "grid-cols-2" : "grid-cols-3")} data-testid={testId}>
      {items.map((item, index) => (
        <li key={index}>
          <button
            type="button"
            className="nodrag relative block aspect-square w-full cursor-zoom-in overflow-hidden rounded-md border bg-muted"
            onClick={() => openLightbox({ imageUrl: item.value, title: item.label ?? `Image ${index + 1}` })}
            aria-label={`Open ${item.label ?? `image ${index + 1}`} full size`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={item.value} alt={item.label ?? `Image ${index + 1}`} className="size-full object-cover" draggable={false} />
            {item.label !== undefined && (
              <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1.5 py-0.5 text-left text-[10px] text-white">
                {item.label}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}
