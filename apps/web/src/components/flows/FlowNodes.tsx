"use client";

import { api } from "@convex/_generated/api";
import { useUpdateNodeInternals, type Node, type NodeProps } from "@xyflow/react";
import { useQuery } from "convex/react";
import { ArrowUpRightIcon, ChevronRightIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  describeEdgeSource,
  estimateEdgeItemCount,
  FLOW_NODE_SPECS,
  getNodeOutputItems,
  getRouterSlots,
  isRunnableNode,
  MAX_LIST_COUNT,
  MAX_VARIATIONS,
  type FlowNode,
  type ImageSource,
} from "@flock/flows";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fileNameFromUrl } from "@/lib/flows/image-library";
import { useFlowEditor } from "./flow-editor-context";
import { ImageLibraryPicker } from "./ImageLibraryPicker";
import { ImageItems, TextItems, VariableEditor, WireListControls } from "./FlowListParts";
import { FlowNodeCard, PORT_COLOR_VARIABLE } from "./FlowNodeCard";
import { GeneratedImageHistoryRow } from "./FlowRunHistory";
import { FlowTextField } from "./FlowTextField";
import { toSecureImageUrl } from "@/lib/flows/image-url";
import { FLOW_TOOLTIP_DELAY_MS } from "./flow-tooltip";
import { TransparentImagePreview } from "@/components/ui/transparent-image-preview";

/*
  React Flow node types for Flows. Each one reads its FlowNode from `data`
  and writes only through the editor's `dispatch`.
*/

export type FlowCanvasNode = Node<{ flowNode: FlowNode }, FlowNode["kind"]>;

function TextFlowNode({ data, selected }: NodeProps<FlowCanvasNode>) {
  const node = data.flowNode;
  return (
    <FlowNodeCard node={node} isSelected={selected} isRunnable={false}>
      <FlowTextField node={node} className="max-h-48 min-h-20 resize-none" />
      <VariableEditor node={node} />
    </FlowNodeCard>
  );
}

function PromptFlowNode({ data, selected }: NodeProps<FlowCanvasNode>) {
  const { graph, isDebugEnabled, flowId } = useFlowEditor();
  const node = data.flowNode;
  const items = getNodeOutputItems({ graph, node });
  return (
    <FlowNodeCard node={node} isSelected={selected} isRunnable={isRunnableNode({ graph, nodeId: node.id })}>
      <FlowTextField node={node} className="max-h-48 min-h-20 resize-none" />
      <VariableEditor node={node} />
      <ListCountField node={node} />
      <WireListControls node={node} isCompact />
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>Output</span>
          {items === undefined && <span>None yet</span>}
          {items !== undefined && items.length > 1 && <span>{items.length} items</span>}
        </div>
        {items !== undefined && <TextItems items={items} testId={`flow-output-${node.id}`} />}
      </div>
      {isDebugEnabled && <RunDebugPanel flowId={flowId} nodeId={node.id} />}
    </FlowNodeCard>
  );
}

/*
  How many pieces of copy one run writes: one, or a list.
*/
export function ListCountField({ node }: { node: FlowNode }) {
  const { updateNodeData } = useFlowEditor();
  if (node.kind !== "prompt") {
    return null;
  }
  const listCount = node.data.listCount ?? 1;
  const options = Array.from({ length: MAX_LIST_COUNT }, (_unused, index) => index + 1);
  return (
    <label className="nodrag flex items-center justify-between gap-2 text-xs text-muted-foreground">
      Writes
      <Select
        items={options.map((count) => ({ value: count, label: count === 1 ? "One piece" : `A list of ${count}` }))}
        value={listCount}
        onValueChange={(value) => {
          if (typeof value === "number") {
            void updateNodeData({ nodeId: node.id, patch: { listCount: value } });
          }
        }}
      >
        <SelectTrigger size="sm" className="w-36" aria-label="How many pieces of copy each run writes">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {options.map((count) => (
            <SelectItem key={count} value={count}>
              {count === 1 ? "One piece" : `A list of ${count}`}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}

/*
  Images made per prompt.
*/
export function VariationsField({ node }: { node: FlowNode }) {
  const { updateNodeData } = useFlowEditor();
  if (node.kind !== "generate") {
    return null;
  }
  const variations = node.data.variations ?? 1;
  const options = Array.from({ length: MAX_VARIATIONS }, (_unused, index) => index + 1);
  return (
    <label className="nodrag flex items-center justify-between gap-2 text-xs text-muted-foreground">
      Variations
      <Select
        items={options.map((count) => ({ value: count, label: count === 1 ? "1 image" : `${count} images` }))}
        value={variations}
        onValueChange={(value) => {
          if (typeof value === "number") {
            void updateNodeData({ nodeId: node.id, patch: { variations: value } });
          }
        }}
      >
        <SelectTrigger size="sm" className="w-36" aria-label="Images made per prompt">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {options.map((count) => (
            <SelectItem key={count} value={count}>
              {count === 1 ? "1 image" : `${count} images`}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}

export function RunDebugPanel({ flowId, nodeId }: { flowId: ReturnType<typeof useFlowEditor>["flowId"]; nodeId: string }) {
  const latestRun = useQuery(api.flows.getLatestRun, { flowId, nodeId });
  if (latestRun === undefined) {
    return null;
  }
  return (
    <Collapsible className="nodrag nowheel overflow-hidden rounded-md border bg-muted/40 text-xs" data-testid="flow-debug-panel">
      <CollapsibleTrigger className="group/debug flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50">
        <ChevronRightIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[panel-open]/debug:rotate-90"
        />
        <span className="font-medium">Inspect</span>
        {latestRun === null ? (
          <span className="text-muted-foreground">No runs yet</span>
        ) : (
          <>
            <Badge variant={latestRun.status === "failed" ? "destructive" : "success"}>
              {latestRun.status === "failed" ? "Failed" : "Succeeded"}
            </Badge>
            {latestRun.isMockRun && <Badge variant="outline">Mock</Badge>}
            <Badge variant="outline" className="ml-auto">
              {latestRun.creditCost} credit{latestRun.creditCost === 1 ? "" : "s"}
            </Badge>
          </>
        )}
      </CollapsibleTrigger>
      {latestRun !== null && (
        <CollapsibleContent className="flex flex-col border-t">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-2 pt-2">
            <dt className="text-muted-foreground">Model</dt>
            <dd className="truncate font-mono text-2xs" title={latestRun.modelId}>
              {latestRun.modelId}
            </dd>
          </dl>
          <span className="px-2 pt-2 pb-1.5 text-muted-foreground">Prompt sent</span>
          <ScrollArea className="border-t bg-background [&>[data-slot=scroll-area-viewport]]:max-h-40">
            <pre className="p-2 font-mono text-2xs leading-relaxed whitespace-pre-wrap">{latestRun.resolvedPrompt}</pre>
          </ScrollArea>
          {latestRun.errorMessage !== undefined && <p className="border-t px-2 py-2 text-destructive">{latestRun.errorMessage}</p>}
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}

function ImageFlowNode({ data, selected }: NodeProps<FlowCanvasNode>) {
  const node = data.flowNode;
  return (
    <FlowNodeCard node={node} isSelected={selected} isRunnable={false}>
      <ImageSourceEditor node={node} />
    </FlowNodeCard>
  );
}

function GenerateFlowNode({ data, selected }: NodeProps<FlowCanvasNode>) {
  const node = data.flowNode;
  const { graph, isDebugEnabled, flowId } = useFlowEditor();
  return (
    <FlowNodeCard node={node} isSelected={selected} isRunnable={isRunnableNode({ graph, nodeId: node.id })}>
      <WireListControls node={node} isCompact />
      <GeneratedImage node={node} />
      <GeneratedImageHistoryRow node={node} />
      {isDebugEnabled && <RunDebugPanel flowId={flowId} nodeId={node.id} />}
    </FlowNodeCard>
  );
}

/*
  What a Generate image node made, or what it needs before it can make
  anything.
*/
export function GeneratedImage({
  node,
  isLarge = false,
  emptyHint = "Wire a prompt into this node to generate an image. Wired images become references.",
}: {
  node: FlowNode;
  isLarge?: boolean;
  emptyHint?: string;
}) {
  const { graph } = useFlowEditor();
  const items = getNodeOutputItems({ graph, node });
  if (items === undefined) {
    const hint = isRunnableNode({ graph, nodeId: node.id }) ? "Run this node to make the image." : emptyHint;
    return (
      <div
        className="flex min-h-28 items-center justify-center rounded-md border border-dashed px-3 py-4 text-center text-xs text-muted-foreground"
        data-testid={`flow-image-output-${node.id}`}
      >
        {hint}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <ImageItems items={items} isLarge={isLarge} testId={`flow-image-output-${node.id}`} />
      <ModelCredit nodeId={node.id} />
    </div>
  );
}

/*
  A Router is for tidying wires. Its rows are the card's ports: each wire
  in on the left comes straight back out on the right of the same row, in
  its own color, and the empty row at the bottom takes the next wire.
*/
function RouterFlowNode({ id, data, selected }: NodeProps<FlowCanvasNode>) {
  const node = data.flowNode;
  const { graph } = useFlowEditor();
  const updateNodeInternals = useUpdateNodeInternals();
  const slots = getRouterSlots({ graph, nodeId: node.id });
  const handleKey = slots.map((slot) => `${slot.slot}:${slot.type ?? ""}`).join(",");
  /*
    React Flow measures handles once, so tell it when rows come and go or
    a new row would not take a wire.
  */
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, handleKey, updateNodeInternals]);
  const isEmpty = slots.every((slot) => slot.type === null);
  return (
    <FlowNodeCard node={node} isSelected={selected} isRunnable={false}>
      {isEmpty && (
        <p className="rounded-md border border-dashed px-3 py-2 text-center text-xs text-muted-foreground">
          Wire anything in. Each wire comes back out on its own row.
        </p>
      )}
    </FlowNodeCard>
  );
}

/*
  The properties panel's view of a Router: each row with what it carries
  and how many items.
*/
export function RouterRows({ node }: { node: FlowNode }) {
  const { graph } = useFlowEditor();
  const slots = getRouterSlots({ graph, nodeId: node.id }).filter((slot) => slot.type !== null);
  if (slots.length === 0) {
    return (
      <p className="rounded-md border border-dashed px-3 py-3 text-center text-xs text-muted-foreground">
        Wire anything in. Each wire comes back out on its own row, so you can gather wires here and send them on
        tidily.
      </p>
    );
  }
  return (
    <section className="flex flex-col gap-1.5" aria-label="Rows">
      <span className="text-xs text-muted-foreground">Rows</span>
      <ol className="flex flex-col divide-y rounded-md border text-xs">
        {slots.map((slot, index) => {
          const type = slot.type ?? "text";
          const count = slot.inputEdge === undefined ? 0 : estimateEdgeItemCount({ graph, edge: slot.inputEdge });
          const sendsTo = slot.outputEdges.length;
          return (
            <li key={slot.slot} className="flex items-center gap-2 px-2.5 py-1.5" data-testid={`flow-router-row-${slot.slot}`}>
              <span className="w-4 shrink-0 font-mono text-muted-foreground">{index + 1}</span>
              <span
                className="size-2 shrink-0 rounded-full border-2"
                style={{ borderColor: PORT_COLOR_VARIABLE[type] }}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1 truncate">
                {slot.inputEdge === undefined ? "Nothing wired in" : describeEdgeSource({ graph, edge: slot.inputEdge })}
              </span>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {count} item{count === 1 ? "" : "s"} · {sendsTo === 0 ? "not sent on" : `to ${sendsTo}`}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="text-xs text-muted-foreground">Each row passes through as it is. No model, no credits.</p>
    </section>
  );
}

/*
  A short name for a node, such as "Text: Winter sale".
*/
export function describeSource(node: FlowNode): string {
  const label = FLOW_NODE_SPECS[node.kind].label;
  const preview =
    node.kind === "text"
      ? node.data.text
      : node.kind === "prompt"
        ? node.data.instruction
        : node.kind === "image" && node.data.source.kind === "asset"
          ? (node.data.source.name ?? "")
          : "";
  const trimmed = preview.trim();
  return trimmed.length === 0 ? label : `${label}: ${trimmed.slice(0, 40)}${trimmed.length > 40 ? "…" : ""}`;
}

const MODEL_LABELS: Record<string, string> = {
  "@cf/black-forest-labs/flux-2-klein-4b": "FLUX.2 klein on Cloudflare",
  resize: "Flock's image tools (no model, free)",
  compose: "Flock's image tools (no model, free)",
  "flock-mock-image-model": "Placeholder image (no image model set up)",
};

/*
  Which model made the current result, so a person always knows what ran.
*/
function ModelCredit({ nodeId }: { nodeId: string }) {
  const { flowId } = useFlowEditor();
  const latestRun = useQuery(api.flows.getLatestRun, { flowId, nodeId });
  if (latestRun === undefined || latestRun === null || latestRun.status !== "succeeded") {
    return null;
  }
  return (
    <p className="truncate text-xs text-muted-foreground">
      Made with {MODEL_LABELS[latestRun.modelId] ?? latestRun.modelId}
    </p>
  );
}

/*
  Shows an Image node's picture, or lets the person choose one from a link
  or their library. Shared by the canvas card and the properties panel.
*/
export function ImageSourceEditor({ node }: { node: FlowNode }) {
  const { dispatch, openLightbox } = useFlowEditor();
  const source: ImageSource = node.kind === "image" ? node.data.source : { kind: "none" };
  const [linkDraft, setLinkDraft] = useState("");
  const isLinkValid = /^https?:\/\/\S+$/i.test(linkDraft.trim());

  function setSource(nextSource: ImageSource) {
    void dispatch({ name: "updateNodeData", input: { id: node.id, data: { source: nextSource } } });
  }

  function applyLink(url: string) {
    const trimmed = url.trim();
    if (!/^https?:\/\/\S+$/i.test(trimmed)) {
      return false;
    }
    setSource({ kind: "url", url: toSecureImageUrl(trimmed) });
    setLinkDraft("");
    return true;
  }

  function submitLink(event: FormEvent) {
    event.preventDefault();
    applyLink(linkDraft);
  }

  const imageUrl = source.kind === "none" ? null : source.url;
  const title = source.kind === "asset" ? (source.name ?? "Library image") : source.kind === "url" ? fileNameFromUrl(source.url) : "";
  return (
    <>
      {imageUrl !== null ? (
        <div className="group relative">
          <button
            type="button"
            className="nodrag block w-full cursor-zoom-in overflow-hidden rounded-md border bg-muted"
            onClick={() => openLightbox({ imageUrl, title })}
            aria-label={`Open ${title} full size`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={imageUrl} alt={title} className="max-h-60 w-full object-contain" draggable={false} />
          </button>
          <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label="Remove image" className="absolute top-1.5 right-1.5">
            <Button
              variant="secondary"
              size="icon-xs"
              className="nodrag opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
              aria-label="Remove image"
              onClick={() => setSource({ kind: "none" })}
            >
              <XIcon />
            </Button>
          </IconButtonTooltip>
          <p className="mt-1 truncate text-xs text-muted-foreground">{title}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <ImageLibraryPicker
            onPick={(item) =>
              setSource(
                item.assetId === undefined
                  ? { kind: "url", url: item.url }
                  : { kind: "asset", assetId: item.assetId, url: item.url, name: item.name },
              )
            }
          />
          <form className="flex gap-1.5" onSubmit={submitLink}>
            <Input
              className="nodrag h-8 text-sm"
              placeholder="Or paste an image link"
              value={linkDraft}
              onChange={(event) => setLinkDraft(event.target.value)}
              onPaste={(event) => {
                /*
                  A pasted link is used straight away; typing one needs Use.
                */
                if (applyLink(event.clipboardData.getData("text"))) {
                  event.preventDefault();
                }
              }}
              aria-label="Image link"
            />
            <Button type="submit" variant="outline" className="nodrag" disabled={!isLinkValid}>
              Use
            </Button>
          </form>
        </div>
      )}
    </>
  );
}

function BrandFlowNode({ data, selected }: NodeProps<FlowCanvasNode>) {
  const node = data.flowNode;
  return (
    <FlowNodeCard node={node} isSelected={selected} isRunnable={false}>
      <BrandSummary />
    </FlowNodeCard>
  );
}

export function BrandSummary() {
  const { sessionId } = useFlowEditor();
  const brandKit = useQuery(api.brandKits.getActiveBrandKit, sessionId === null ? "skip" : { sessionId });
  return (
    <>
      {brandKit === undefined ? (
        <p className="text-xs text-muted-foreground">Loading your brand…</p>
      ) : brandKit === null ? (
        <div className="flex flex-col items-start gap-2">
          <p className="text-xs text-muted-foreground">No brand kit yet. Wired steps use plain styling until you add one.</p>
          <Button
            variant="outline"
            size="sm"
            className="nodrag"
            render={<Link href="/brand" />}
            nativeButton={false}
          >
            Set up your brand
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            {brandKit.logoUrl !== undefined && (
              <TransparentImagePreview
                src={brandKit.logoUrl}
                alt={`${brandKit.name} logo`}
                className="shrink-0 rounded-md border p-1"
                imageClassName="h-7 max-w-24 object-contain"
                title="Checks show where the logo is transparent"
              />
            )}
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{brandKit.name}</span>
          </div>
          {(brandKit.colors?.length ?? 0) > 0 && (
            <div className="flex flex-wrap gap-1" aria-label="Brand colors">
              {brandKit.colors?.slice(0, 8).map((color) => (
                <span
                  key={`${color.hex}-${color.name ?? ""}`}
                  className="size-5 rounded-full border"
                  style={{ background: color.hex }}
                  title={color.name ?? color.hex}
                />
              ))}
            </div>
          )}
          {brandKit.toneOfVoice !== undefined && brandKit.toneOfVoice.descriptors.length > 0 && (
            <p className="text-xs text-muted-foreground">Voice: {brandKit.toneOfVoice.descriptors.join(" · ")}</p>
          )}
          {/*
            Full width at the bottom so a long brand name never squeezes it.
          */}
          <Button
            variant="outline"
            size="sm"
            className="nodrag mt-1 w-full"
            render={<Link href="/brand" target="_blank" rel="noopener" />}
            nativeButton={false}
          >
            Open brand
            <ArrowUpRightIcon />
          </Button>
        </div>
      )}
    </>
  );
}

export const FLOW_SOURCE_NODE_TYPES = {
  text: TextFlowNode,
  prompt: PromptFlowNode,
  image: ImageFlowNode,
  generate: GenerateFlowNode,
  brand: BrandFlowNode,
  router: RouterFlowNode,
};
