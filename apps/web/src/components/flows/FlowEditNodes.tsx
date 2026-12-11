"use client";

import { NodeResizeControl, type NodeProps } from "@xyflow/react";
import { Trash2Icon } from "lucide-react";
import { useState } from "react";
import {
  COMPOSE_LOGO_OFFSET,
  COMPOSE_LOGO_SIZE,
  getNodeOutputItems,
  getRouterPortType,
  isRunnableNode,
  LOGO_CORNERS,
  RESIZE_FOCUS,
  RESIZE_PRESETS,
  TEXT_COLORS,
  TEXT_POSITIONS,
  type FlowNode,
} from "@flock/flows";
import { Button } from "@/components/ui/button";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import { InlineRename } from "@/components/rename/InlineRename";
import { cn } from "@/lib/utils";
import { ComposeLivePreview, getComposeSources, setLiveComposeSettings } from "./ComposePreview";
import { useFlowEditor } from "./flow-editor-context";
import { ImageItems, TextItems, WireListControls } from "./FlowListParts";
import { FlowNodeCard } from "./FlowNodeCard";
import { GeneratedImage, RunDebugPanel, type FlowCanvasNode } from "./FlowNodes";
import { FLOW_TOOLTIP_DELAY_MS } from "./flow-tooltip";

/*
  The edit, finish and helper nodes: Resize and crop, Compose, Output,
  Note and Group.
*/

function OptionField<Value extends string>({
  label,
  ariaLabel,
  value,
  options,
  onChange,
}: {
  label: string;
  ariaLabel: string;
  value: Value;
  options: { value: Value; label: string }[];
  onChange: (value: Value) => void;
}) {
  return (
    <label className="nodrag flex items-center justify-between gap-2 text-xs text-muted-foreground">
      {label}
      <Select
        items={options}
        value={value}
        onValueChange={(next) => {
          if (typeof next === "string") {
            onChange(next as Value);
          }
        }}
      >
        <SelectTrigger size="sm" className="w-40" aria-label={ariaLabel}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}

const FOCUS_LABELS: Record<(typeof RESIZE_FOCUS)[number], string> = {
  center: "Center",
  top: "Top",
  bottom: "Bottom",
  left: "Left",
  right: "Right",
};

export function ResizeSettings({ node }: { node: FlowNode }) {
  const { updateNodeData } = useFlowEditor();
  if (node.kind !== "resize") {
    return null;
  }
  return (
    <>
      <OptionField
        label="Size"
        ariaLabel="Crop size"
        value={node.data.preset ?? "hero"}
        options={Object.entries(RESIZE_PRESETS).map(([value, preset]) => ({
          value: value as keyof typeof RESIZE_PRESETS,
          label: preset.label,
        }))}
        onChange={(preset) => void updateNodeData({ nodeId: node.id, patch: { preset } })}
      />
      <OptionField
        label="Keep"
        ariaLabel="Part of the picture to keep"
        value={node.data.focus ?? "center"}
        options={RESIZE_FOCUS.map((focus) => ({ value: focus, label: FOCUS_LABELS[focus] }))}
        onChange={(focus) => void updateNodeData({ nodeId: node.id, patch: { focus } })}
      />
    </>
  );
}

const CORNER_LABELS: Record<(typeof LOGO_CORNERS)[number], string> = {
  "top-left": "Top left",
  "top-right": "Top right",
  "bottom-left": "Bottom left",
  "bottom-right": "Bottom right",
  none: "No logo",
};

const TEXT_POSITION_LABELS: Record<(typeof TEXT_POSITIONS)[number], string> = {
  top: "Top",
  center: "Middle",
  bottom: "Bottom",
};

const TEXT_COLOR_LABELS: Record<(typeof TEXT_COLORS)[number], string> = {
  white: "White",
  black: "Black",
  brand: "Brand color",
};

/*
  A labelled slider that shows its value while dragging and saves once on
  release, so a drag is one change rather than dozens.
*/
function SliderField({
  label,
  value,
  min,
  max,
  unit,
  onLive,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  onLive?: (value: number | null) => void;
  onCommit: (value: number) => void;
}) {
  const [dragValue, setDragValue] = useState<number | null>(null);
  const shown = dragValue ?? value;
  return (
    <div className="nodrag flex items-center justify-between gap-3 text-xs text-muted-foreground">
      <span className="w-16 shrink-0">{label}</span>
      <Slider
        className="flex-1"
        aria-label={label}
        min={min}
        max={max}
        step={1}
        value={shown}
        onValueChange={(next) => {
          const dragged = Array.isArray(next) ? (next[0] ?? value) : next;
          setDragValue(dragged);
          onLive?.(dragged);
        }}
        onValueCommitted={(next) => {
          setDragValue(null);
          const committed = Array.isArray(next) ? (next[0] ?? value) : next;
          if (committed !== value) {
            onCommit(committed);
          }
          onLive?.(null);
        }}
      />
      <span className="w-9 shrink-0 text-right tabular-nums text-foreground">
        {shown}
        {unit}
      </span>
    </div>
  );
}

export function ComposeSettings({ node }: { node: FlowNode }) {
  const { updateNodeData } = useFlowEditor();
  if (node.kind !== "compose") {
    return null;
  }
  return (
    <>
      <OptionField
        label="Logo"
        ariaLabel="Logo corner"
        value={node.data.logoCorner ?? "top-left"}
        options={LOGO_CORNERS.map((corner) => ({ value: corner, label: CORNER_LABELS[corner] }))}
        onChange={(logoCorner) => void updateNodeData({ nodeId: node.id, patch: { logoCorner } })}
      />
      {(node.data.logoCorner ?? "top-left") !== "none" && (
        <>
          <SliderField
            label="Logo size"
            unit="%"
            min={COMPOSE_LOGO_SIZE.min}
            max={COMPOSE_LOGO_SIZE.max}
            value={node.data.logoSize ?? COMPOSE_LOGO_SIZE.default}
            onLive={(live) => setLiveComposeSettings(node.id, live === null ? null : { logoSize: live })}
            onCommit={(logoSize) => void updateNodeData({ nodeId: node.id, patch: { logoSize } })}
          />
          <SliderField
            label="Inset X"
            unit="%"
            min={COMPOSE_LOGO_OFFSET.min}
            max={COMPOSE_LOGO_OFFSET.max}
            value={node.data.logoOffsetX ?? COMPOSE_LOGO_OFFSET.default}
            onLive={(live) => setLiveComposeSettings(node.id, live === null ? null : { logoOffsetX: live })}
            onCommit={(logoOffsetX) => void updateNodeData({ nodeId: node.id, patch: { logoOffsetX } })}
          />
          <SliderField
            label="Inset Y"
            unit="%"
            min={COMPOSE_LOGO_OFFSET.min}
            max={COMPOSE_LOGO_OFFSET.max}
            value={node.data.logoOffsetY ?? COMPOSE_LOGO_OFFSET.default}
            onLive={(live) => setLiveComposeSettings(node.id, live === null ? null : { logoOffsetY: live })}
            onCommit={(logoOffsetY) => void updateNodeData({ nodeId: node.id, patch: { logoOffsetY } })}
          />
        </>
      )}
      <OptionField
        label="Text"
        ariaLabel="Text position"
        value={node.data.textPosition ?? "bottom"}
        options={TEXT_POSITIONS.map((position) => ({ value: position, label: TEXT_POSITION_LABELS[position] }))}
        onChange={(textPosition) => void updateNodeData({ nodeId: node.id, patch: { textPosition } })}
      />
      <OptionField
        label="Text color"
        ariaLabel="Text color"
        value={node.data.textColor ?? "white"}
        options={TEXT_COLORS.map((color) => ({ value: color, label: TEXT_COLOR_LABELS[color] }))}
        onChange={(textColor) => void updateNodeData({ nodeId: node.id, patch: { textColor } })}
      />
    </>
  );
}

function ResizeFlowNode({ data, selected }: NodeProps<FlowCanvasNode>) {
  const node = data.flowNode;
  const { graph, isDebugEnabled, flowId } = useFlowEditor();
  return (
    <FlowNodeCard node={node} isSelected={selected} isRunnable={isRunnableNode({ graph, nodeId: node.id })}>
      <ResizeSettings node={node} />
      <GeneratedImage node={node} emptyHint="Wire an image in to crop it to an email size." />
      {isDebugEnabled && <RunDebugPanel flowId={flowId} nodeId={node.id} />}
    </FlowNodeCard>
  );
}

function ComposeFlowNode({ data, selected }: NodeProps<FlowCanvasNode>) {
  const node = data.flowNode;
  const { graph, isDebugEnabled, flowId } = useFlowEditor();
  return (
    <FlowNodeCard node={node} isSelected={selected} isRunnable={isRunnableNode({ graph, nodeId: node.id })}>
      <ComposeSettings node={node} />
      <WireListControls node={node} isCompact />
      {/*
        Once an image is wired the live preview stands in for the result:
        it looks the same, so the card shows one picture. The side panel
        keeps the last applied image too.
      */}
      {getComposeSources({ graph, nodeId: node.id }).imageUrl === null ? (
        <GeneratedImage
          node={node}
          emptyHint="Wire an image in. Add a Logo image or Brand for the logo and Headline for a line of copy."
        />
      ) : (
        <ComposeLivePreview node={node} />
      )}
      {isDebugEnabled && <RunDebugPanel flowId={flowId} nodeId={node.id} />}
    </FlowNodeCard>
  );
}

/*
  A named result at the end of a flow. Shows what arrives, ready to copy
  or open.
*/
export function OutputResult({ node }: { node: FlowNode }) {
  const { graph } = useFlowEditor();
  const items = getNodeOutputItems({ graph, node });
  if (items === undefined) {
    return (
      <p className="rounded-md border border-dashed px-3 py-3 text-center text-xs text-muted-foreground">
        Wire a finished result in. It shows here once the step before it has run.
      </p>
    );
  }
  return getRouterPortType({ graph, nodeId: node.id }) === "image" ? (
    <ImageItems items={items} testId={`flow-output-${node.id}`} />
  ) : (
    <TextItems items={items} testId={`flow-output-${node.id}`} />
  );
}

export function OutputNameField({ node }: { node: FlowNode }) {
  const { updateNodeData } = useFlowEditor();
  const savedName = node.kind === "output" ? (node.data.name ?? "") : "";
  const [draft, setDraft] = useState(savedName);
  if (node.kind !== "output") {
    return null;
  }
  return (
    <Input
      className="nodrag h-8 text-sm"
      placeholder="Name this result, such as Hero image"
      aria-label="Result name"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft.trim() !== savedName) {
          void updateNodeData({ nodeId: node.id, patch: { name: draft.trim() } });
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function OutputFlowNode({ data, selected }: NodeProps<FlowCanvasNode>) {
  const node = data.flowNode;
  return (
    <FlowNodeCard node={node} isSelected={selected} isRunnable={false}>
      <OutputNameField key={node.kind === "output" ? (node.data.name ?? "") : ""} node={node} />
      <OutputResult node={node} />
    </FlowNodeCard>
  );
}

function DeleteNodeButton({ nodeId, className }: { nodeId: string; className?: string }) {
  const { dispatch } = useFlowEditor();
  return (
    <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label="Delete">
      <Button
        variant="ghost"
        size="icon-xs"
        className={cn("nodrag", className)}
        aria-label="Delete"
        onClick={() => void dispatch({ name: "removeNodes", input: { ids: [nodeId] } })}
      >
        <Trash2Icon />
      </Button>
    </IconButtonTooltip>
  );
}

/*
  A sticky note: free text for whoever reads the flow. No ports, never runs.
*/
function NoteFlowNode({ data, selected }: NodeProps<FlowCanvasNode>) {
  const node = data.flowNode;
  const { updateNodeData } = useFlowEditor();
  const savedText = node.kind === "note" ? node.data.text : "";
  const [draft, setDraft] = useState(savedText);
  const [lastSaved, setLastSaved] = useState(savedText);
  if (savedText !== lastSaved) {
    setLastSaved(savedText);
    setDraft(savedText);
  }
  return (
    <div
      className={cn("flow-note group/note relative flex flex-col rounded-[var(--flow-node-radius)] border p-3 shadow-sm", selected && "flow-node-selected")}
      data-testid={`flow-node-${node.id}`}
    >
      <div className="mb-1 flex items-center justify-between">
        <span className="font-mono text-[11px] tracking-wide text-muted-foreground uppercase">Note</span>
        <DeleteNodeButton nodeId={node.id} className="opacity-0 transition-opacity group-hover/note:opacity-100 focus-visible:opacity-100" />
      </div>
      <Textarea
        className="nodrag nowheel min-h-24 resize-none border-0 bg-transparent p-0 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
        placeholder="Write a note for whoever reads this flow"
        aria-label="Note"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft !== savedText) {
            void updateNodeData({ nodeId: node.id, patch: { text: draft } });
          }
        }}
      />
    </div>
  );
}

/*
  A labelled frame. It sits behind the other nodes and carries its members
  (data.memberIds) when dragged (see FlowEditor). Click the name to rename it.
*/
function GroupFlowNode({ data, selected }: NodeProps<FlowCanvasNode>) {
  const node = data.flowNode;
  const { dispatch, updateNodeData } = useFlowEditor();
  const savedLabel = node.kind === "group" ? node.data.label : "";
  async function renameGroup(label: string) {
    const isSaved = await updateNodeData({ nodeId: node.id, patch: { label } });
    if (!isSaved) {
      throw new Error("The group name wasn't saved.");
    }
  }
  return (
    <div
      className={cn("flow-group group/frame relative h-full w-full rounded-[var(--flow-node-radius)] border-2 border-dashed", selected && "flow-node-selected")}
      data-testid={`flow-node-${node.id}`}
    >
      <NodeResizeControl
        minWidth={240}
        minHeight={160}
        position="bottom-right"
        autoScale={false}
        className="!size-5 !rounded-full !border-0 !bg-transparent"
        onResizeEnd={(_event, params) => {
          void dispatch({
            name: "resizeNode",
            input: { id: node.id, size: { width: Math.round(params.width), height: Math.round(params.height) } },
          });
        }}
      />
      <div className="absolute top-2 right-2 left-2 flex items-center gap-1">
        <InlineRename
          name={savedLabel || "Group"}
          rename={renameGroup}
          ariaLabel="Group name"
          className="min-w-0 flex-1"
          testId={`flow-group-name-${node.id}`}
        />
        <DeleteNodeButton nodeId={node.id} className="opacity-0 transition-opacity group-hover/frame:opacity-100 focus-visible:opacity-100" />
      </div>
    </div>
  );
}

export const FLOW_EDIT_NODE_TYPES = {
  resize: ResizeFlowNode,
  compose: ComposeFlowNode,
  output: OutputFlowNode,
  note: NoteFlowNode,
  group: GroupFlowNode,
};
