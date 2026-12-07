"use client";

import { api } from "@convex/_generated/api";
import type { Node, NodeProps } from "@xyflow/react";
import { useQuery } from "convex/react";
import { LinkIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { isRunnableNode, isSourceNode, type FlowNode, type ImageSource } from "@flock/flows";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useFlowEditor } from "./flow-editor-context";
import { FlowNodeCard } from "./FlowNodeCard";

/*
  React Flow node types for Flows. Each one reads its FlowNode from `data`
  and writes only through the editor's `dispatch`.
*/

export type FlowCanvasNode = Node<{ flowNode: FlowNode }, FlowNode["kind"]>;

const TEXT_SAVE_DELAY_MS = 500;

function TextFlowNode({ data, selected }: NodeProps<FlowCanvasNode>) {
  const { graph, dispatch, isDebugEnabled, flowId } = useFlowEditor();
  const node = data.flowNode;
  const isSource = isSourceNode({ graph, nodeId: node.id });
  const serverText = node.kind === "text" ? node.data.text : "";
  const [draftText, setDraftText] = useState(serverText);
  const [isEditing, setIsEditing] = useState(false);
  const [lastServerText, setLastServerText] = useState(serverText);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /*
    Adopt text that changed on the server (an agent edit, another tab)
    unless the person is typing in this box right now.
  */
  if (serverText !== lastServerText) {
    setLastServerText(serverText);
    if (!isEditing) {
      setDraftText(serverText);
    }
  }

  function save(text: string) {
    if (saveTimer.current !== null) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (text !== serverText) {
      void dispatch({ name: "updateNodeData", input: { id: node.id, data: { text } } });
    }
  }

  const outputText = node.output?.text;
  return (
    <FlowNodeCard node={node} isSelected={selected} isRunnable={isRunnableNode({ graph, nodeId: node.id })}>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        {isSource ? "Text" : "Instruction"}
        <Textarea
          className="nodrag nowheel max-h-48 min-h-20 resize-none text-sm text-foreground"
          value={draftText}
          placeholder={isSource ? "Paste a brief or write copy" : "Write a subject line from the inputs"}
          onFocus={() => setIsEditing(true)}
          onChange={(event) => {
            const text = event.target.value;
            setDraftText(text);
            if (saveTimer.current !== null) {
              clearTimeout(saveTimer.current);
            }
            saveTimer.current = setTimeout(() => save(text), TEXT_SAVE_DELAY_MS);
          }}
          onBlur={() => {
            setIsEditing(false);
            save(draftText);
          }}
        />
      </label>
      {!isSource && (
        <div className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Output</span>
          <div
            className="nowheel max-h-56 min-h-12 overflow-y-auto rounded-md border border-dashed px-2.5 py-2 text-sm whitespace-pre-wrap select-text"
            data-testid={`flow-output-${node.id}`}
          >
            {outputText ?? <span className="text-muted-foreground">Press ▶ to generate.</span>}
          </div>
        </div>
      )}
      {isDebugEnabled && !isSource && <RunDebugPanel flowId={flowId} nodeId={node.id} />}
    </FlowNodeCard>
  );
}

function RunDebugPanel({ flowId, nodeId }: { flowId: ReturnType<typeof useFlowEditor>["flowId"]; nodeId: string }) {
  const latestRun = useQuery(api.flows.getLatestRun, { flowId, nodeId });
  if (latestRun === undefined) {
    return null;
  }
  if (latestRun === null) {
    return <p className="font-mono text-[11px] text-muted-foreground">debug: no runs yet</p>;
  }
  return (
    <details className="nodrag nowheel rounded-md bg-muted/60 p-2 font-mono text-[11px]" open>
      <summary className="cursor-pointer">
        debug: {latestRun.status} · {latestRun.modelId}
        {latestRun.isMockRun ? " (mock)" : ""} · {latestRun.creditCost} credit
        {latestRun.creditCost === 1 ? "" : "s"}
      </summary>
      <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap">{latestRun.resolvedPrompt}</pre>
      {latestRun.errorMessage !== undefined && <p className="mt-1 text-destructive">{latestRun.errorMessage}</p>}
    </details>
  );
}

function ImageFlowNode({ data, selected }: NodeProps<FlowCanvasNode>) {
  const { dispatch, openLightbox, sessionId } = useFlowEditor();
  const node = data.flowNode;
  const source: ImageSource = node.kind === "image" ? node.data.source : { kind: "none" };
  const assets = useQuery(api.assets.listForSession, sessionId === null ? "skip" : { sessionId });
  const libraryImages = (assets ?? []).filter((asset) => asset.mimeType?.startsWith("image/") ?? true);
  const [linkDraft, setLinkDraft] = useState("");

  function setSource(nextSource: ImageSource) {
    void dispatch({ name: "updateNodeData", input: { id: node.id, data: { source: nextSource } } });
  }

  function submitLink(event: FormEvent) {
    event.preventDefault();
    const url = linkDraft.trim();
    if (!/^https?:\/\//i.test(url)) {
      return;
    }
    setSource({ kind: "url", url });
    setLinkDraft("");
  }

  const imageUrl = source.kind === "none" ? null : source.url;
  const title = source.kind === "asset" ? (source.name ?? "Library image") : "Linked image";
  return (
    <FlowNodeCard node={node} isSelected={selected} isRunnable={false}>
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
          <Button
            variant="secondary"
            size="icon-xs"
            className="nodrag absolute top-1.5 right-1.5 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
            aria-label="Remove image"
            onClick={() => setSource({ kind: "none" })}
          >
            <XIcon />
          </Button>
          <p className="mt-1 truncate text-xs text-muted-foreground">{title}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <form className="flex gap-1.5" onSubmit={submitLink}>
            <Input
              className="nodrag h-8 text-sm"
              placeholder="https://example.com/jacket.png"
              value={linkDraft}
              onChange={(event) => setLinkDraft(event.target.value)}
              aria-label="Image link"
            />
            <Button type="submit" variant="outline" size="icon" className="nodrag" aria-label="Use link">
              <LinkIcon />
            </Button>
          </form>
          <span className="text-xs text-muted-foreground">Or pick from your library</span>
          {libraryImages.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Your library is empty. Images from your brand kit and generated images show up here.
            </p>
          ) : (
            <div className="nodrag nowheel grid max-h-44 grid-cols-3 gap-1.5 overflow-y-auto">
              {libraryImages.map((asset) => (
                <button
                  key={asset._id}
                  type="button"
                  className="aspect-square overflow-hidden rounded-md border bg-muted hover:ring-2 hover:ring-primary/40"
                  title={asset.name}
                  aria-label={`Use ${asset.name}`}
                  onClick={() => setSource({ kind: "asset", assetId: asset._id, url: asset.url, name: asset.name })}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={asset.url} alt="" className="size-full object-cover" draggable={false} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </FlowNodeCard>
  );
}

function BrandFlowNode({ data, selected }: NodeProps<FlowCanvasNode>) {
  const { sessionId } = useFlowEditor();
  const brandKit = useQuery(api.brandKits.getActiveBrandKit, sessionId === null ? "skip" : { sessionId });
  const node = data.flowNode;
  return (
    <FlowNodeCard node={node} isSelected={selected} isRunnable={false}>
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
              // eslint-disable-next-line @next/next/no-img-element
              <img src={brandKit.logoUrl} alt="" className="h-7 max-w-20 rounded object-contain" />
            )}
            <span className="truncate text-sm font-medium">{brandKit.name}</span>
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
    </FlowNodeCard>
  );
}

export const FLOW_NODE_TYPES = {
  text: TextFlowNode,
  image: ImageFlowNode,
  brand: BrandFlowNode,
};
