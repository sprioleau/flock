"use client";

import { api } from "@convex/_generated/api";
import type { FlowRunImages } from "@convex/model/flowRunHistory";
import { useStoreApi } from "@xyflow/react";
import { useQuery } from "convex/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getNodeOutputItems, type FlowNode } from "@flock/flows";
import { Button } from "@/components/ui/button";
import { formatRelativeTime } from "@/components/studio/history/history-grouping";
import { listEarlierImages, type EarlierImage } from "@/lib/flows/run-history";
import { useFlowEditor } from "./flow-editor-context";

/*
  A Generate image node's earlier pictures. Every run is already stored in
  flowRuns; the node itself only keeps the latest output, so without this a
  person who ran the node again lost sight of the image they liked before.

  The card keeps the current image(s) full width and shows the next three
  earlier ones as a thumbnail row under it. The properties panel has the
  full History grid; "All N" on the card selects the node and scrolls the
  panel to it.
*/

const CARD_THUMBNAIL_COUNT = 3;

function useEarlierImages(node: FlowNode): EarlierImage[] | undefined {
  const { flowId, sessionId, graph } = useFlowEditor();
  const runs: FlowRunImages[] | undefined = useQuery(
    api.flows.listNodeRunImages,
    sessionId === null ? "skip" : { flowId, nodeId: node.id, sessionId },
  );
  if (runs === undefined) {
    return undefined;
  }
  const currentUrls = (getNodeOutputItems({ graph, node }) ?? []).map((item) => item.value);
  return listEarlierImages({ runs, currentUrls });
}

/*
  "All N" on the card asks the panel to scroll to History. The panel mounts
  only after the node is selected, and its history may still be loading, so
  the request waits here until the matching History section has rendered and
  takes it. A tiny store rather than editor context keeps this whole feature
  in one file.
*/
let historyScrollRequestNodeId: string | null = null;
const historyScrollListeners = new Set<() => void>();

function requestHistoryScroll(nodeId: string | null) {
  historyScrollRequestNodeId = nodeId;
  historyScrollListeners.forEach((listener) => listener());
}

function subscribeToHistoryScroll(listener: () => void) {
  historyScrollListeners.add(listener);
  return () => {
    historyScrollListeners.delete(listener);
  };
}

/*
  Ticks once a minute so "5m ago" doesn't go stale while the panel is open.
*/
function useNowMs(): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return nowMs;
}

function HistoryThumbnail({ image, caption }: { image: EarlierImage; caption?: string }) {
  const { openLightbox } = useFlowEditor();
  const title = image.label ?? "Earlier image";
  return (
    <button
      type="button"
      className="nodrag group/thumb relative block aspect-square w-full cursor-zoom-in overflow-hidden rounded-md border bg-muted"
      onClick={() => openLightbox({ imageUrl: image.url, title })}
      aria-label={`Open ${image.label ?? "earlier image"}${caption === undefined ? "" : ` from ${caption}`} full size`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={image.url} alt={title} className="size-full object-cover" draggable={false} loading="lazy" />
      {caption !== undefined && (
        <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1.5 py-0.5 text-left text-[10px] text-white">
          {caption}
        </span>
      )}
    </button>
  );
}

/*
  Under the current image on the canvas card: the next three earlier images,
  and "All N" when there are more than fit.
*/
export function GeneratedImageHistoryRow({ node }: { node: FlowNode }) {
  const store = useStoreApi();
  const earlier = useEarlierImages(node);
  if (earlier === undefined || earlier.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1" data-testid={`flow-image-history-${node.id}`}>
      <ul className="grid grid-cols-3 gap-1.5" aria-label="Earlier images">
        {earlier.slice(0, CARD_THUMBNAIL_COUNT).map((image) => (
          <li key={image.key}>
            <HistoryThumbnail image={image} />
          </li>
        ))}
      </ul>
      {earlier.length > CARD_THUMBNAIL_COUNT && (
        <Button
          variant="ghost"
          size="xs"
          className="nodrag self-end text-muted-foreground"
          aria-label={`See all ${earlier.length} earlier images`}
          onClick={() => {
            requestHistoryScroll(node.id);
            /*
              Selecting the node is what opens the panel; this goes through
              React Flow so the editor's own selection state stays the truth.
            */
            store.getState().addSelectedNodes([node.id]);
          }}
        >
          All {earlier.length}
        </Button>
      )}
    </div>
  );
}

/*
  The History section of the properties panel: every earlier image, newest
  first, each with when it was made.
*/
export function GeneratedImageHistory({ node }: { node: FlowNode }) {
  const earlier = useEarlierImages(node);
  const nowMs = useNowMs();
  const sectionRef = useRef<HTMLElement>(null);
  const requestNodeId = useSyncExternalStore(
    subscribeToHistoryScroll,
    () => historyScrollRequestNodeId,
    () => null,
  );
  const hasImages = earlier !== undefined && earlier.length > 0;

  useEffect(() => {
    if (requestNodeId !== node.id || !hasImages) {
      return;
    }
    requestHistoryScroll(null);
    sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [requestNodeId, node.id, hasImages]);

  if (!hasImages) {
    return null;
  }
  return (
    <section ref={sectionRef} className="flex scroll-mt-4 flex-col gap-1.5" aria-label="History" data-testid="flow-panel-history">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>History</span>
        <span>
          {earlier.length} earlier image{earlier.length === 1 ? "" : "s"}
        </span>
      </div>
      <ul className="grid grid-cols-3 gap-1.5">
        {earlier.map((image) => (
          <li key={image.key}>
            <HistoryThumbnail image={image} caption={formatRelativeTime(image.createdAtMs, nowMs)} />
          </li>
        ))}
      </ul>
    </section>
  );
}
