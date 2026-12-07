"use client";

import { api } from "@convex/_generated/api";
import type { Node, NodeProps } from "@xyflow/react";
import { useQuery } from "convex/react";
import { ArrowUpRightIcon, ChevronRightIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { isRunnableNode, isSourceNode, type FlowNode, type ImageSource } from "@flock/flows";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { fileNameFromUrl } from "@/lib/flows/image-library";
import { useFlowEditor } from "./flow-editor-context";
import { ImageLibraryPicker } from "./ImageLibraryPicker";
import { FlowNodeCard } from "./FlowNodeCard";
import { FlowTextField } from "./FlowTextField";

/*
  React Flow node types for Flows. Each one reads its FlowNode from `data`
  and writes only through the editor's `dispatch`.
*/

export type FlowCanvasNode = Node<{ flowNode: FlowNode }, FlowNode["kind"]>;

function TextFlowNode({ data, selected }: NodeProps<FlowCanvasNode>) {
  const { graph, isDebugEnabled, flowId } = useFlowEditor();
  const node = data.flowNode;
  const isSource = isSourceNode({ graph, nodeId: node.id });

  const outputText = node.output?.text;
  return (
    <FlowNodeCard node={node} isSelected={selected} isRunnable={isRunnableNode({ graph, nodeId: node.id })}>
      <FlowTextField node={node} className="max-h-48 min-h-20 resize-none" />
      {!isSource && (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Output</span>
            {outputText === undefined && <span>None yet</span>}
          </div>
          {outputText !== undefined && (
            <div
              className="nowheel max-h-56 overflow-y-auto rounded-md border px-2.5 py-2 text-sm whitespace-pre-wrap select-text"
              data-testid={`flow-output-${node.id}`}
            >
              {outputText}
            </div>
          )}
        </div>
      )}
      {isDebugEnabled && !isSource && <RunDebugPanel flowId={flowId} nodeId={node.id} />}
    </FlowNodeCard>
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
            <dd className="truncate font-mono text-[11px]" title={latestRun.modelId}>
              {latestRun.modelId}
            </dd>
          </dl>
          <span className="px-2 pt-2 pb-1.5 text-muted-foreground">Prompt sent</span>
          <ScrollArea className="border-t bg-background [&>[data-slot=scroll-area-viewport]]:max-h-40">
            <pre className="p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">{latestRun.resolvedPrompt}</pre>
          </ScrollArea>
          {latestRun.errorMessage !== undefined && <p className="border-t px-2 py-2 text-destructive">{latestRun.errorMessage}</p>}
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}

function ImageFlowNode({ data, selected }: NodeProps<FlowCanvasNode>) {
  const node = data.flowNode;
  const { graph, isDebugEnabled, flowId } = useFlowEditor();
  const isSource = isSourceNode({ graph, nodeId: node.id });
  return (
    <FlowNodeCard node={node} isSelected={selected} isRunnable={isRunnableNode({ graph, nodeId: node.id })}>
      {isSource ? <ImageSourceEditor node={node} /> : <GeneratedImage node={node} />}
      {isDebugEnabled && !isSource && <RunDebugPanel flowId={flowId} nodeId={node.id} />}
    </FlowNodeCard>
  );
}

/*
  An image node with inputs wired in shows what its last run made, or says
  what it needs before it can make anything.
*/
export function GeneratedImage({ node }: { node: FlowNode }) {
  const { graph, openLightbox } = useFlowEditor();
  const imageUrl = node.output?.imageUrl;
  if (imageUrl === undefined) {
    const hint = isRunnableNode({ graph, nodeId: node.id })
      ? "Run this node to make the image."
      : "Wire a prompt into this image to generate it. Wired images become references.";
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
      <button
        type="button"
        className="nodrag block w-full cursor-zoom-in overflow-hidden rounded-md border bg-muted"
        onClick={() => openLightbox({ imageUrl, title: "Generated image" })}
        aria-label="Open generated image full size"
        data-testid={`flow-image-output-${node.id}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={imageUrl} alt="Generated image" className="max-h-60 w-full object-contain" draggable={false} />
      </button>
      <ModelCredit nodeId={node.id} />
    </div>
  );
}

const MODEL_LABELS: Record<string, string> = {
  "@cf/black-forest-labs/flux-2-klein-4b": "FLUX.2 klein on Cloudflare",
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
    setSource({ kind: "url", url: trimmed });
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
          <IconButtonTooltip label="Remove image" className="absolute top-1.5 right-1.5">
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
        <p className="text-xs text-muted-foreground">
          No brand kit yet.{" "}
          <Link href="/brand" className="text-primary underline-offset-4 hover:underline">
            Set one up
          </Link>
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            {brandKit.logoUrl !== undefined && (
              <span className="flow-checkerboard inline-flex shrink-0 rounded-md border p-1" title="Checks show where the logo is transparent">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={brandKit.logoUrl} alt={`${brandKit.name} logo`} className="h-7 max-w-24 object-contain" />
              </span>
            )}
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{brandKit.name}</span>
            <IconButtonTooltip label="Open brand kit: email design, colors, voice">
              <Button
                variant="ghost"
                size="icon-sm"
                className="nodrag"
                aria-label="Open brand kit"
                render={<Link href="/brand" target="_blank" rel="noopener" />}
                nativeButton={false}
              >
                <ArrowUpRightIcon />
              </Button>
            </IconButtonTooltip>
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
        </div>
      )}
    </>
  );
}

export const FLOW_NODE_TYPES = {
  text: TextFlowNode,
  image: ImageFlowNode,
  brand: BrandFlowNode,
};
