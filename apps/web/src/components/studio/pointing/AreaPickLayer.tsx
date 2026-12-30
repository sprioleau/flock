"use client";

import { ArrowUpIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { drawCanvasArea } from "@/lib/pointing/canvas-picture";
import { MAX_POINTED_AREAS } from "@/lib/pointing/pointed-context";
import type { Rect } from "@/lib/pointing/blocks-in-area";
import { useEditorStore } from "@/lib/editor-store";
import { cn } from "@/lib/utils";
import { readCanvasViewport } from "@/lib/voice-references/canvas-targets";
import { handOffPromptToComposer, sendPromptThroughComposer } from "../chat/composer-handoff";
import { CanvasPointerLayer } from "./CanvasPointerLayer";
import { placeBox, readArea, summarizeArea } from "./read-area";
import { usePointingStore, type PickedArea } from "./pointing-store";

/*
  Point at an area: drag a box over anything on the canvas and say what
  should change there. The box is picked the moment the drag ends, so the
  words can be about "this" without naming a block.

  Dragging again adds another box, and a click picks the one block under it.
*/

export const CLICK_SLOP_PX = 6;
const CLICK_BOX_PX = 4;
const CARD_WIDTH_PX = 340;
const CARD_HEIGHT_PX = 132;
const CARD_GAP_PX = 10;
const LABEL_HEIGHT_PX = 26;
const PROMPT_INPUT_ID = "area-prompt-input";

export function AreaPickLayer() {
  const isPicking = usePointingStore((state) => state.mode === "area");
  return isPicking ? <AreaPicker /> : null;
}

/*
  Adds a picked area to the next message and draws its picture after.
  False when the box is not over a draft.
*/
export function pickArea(rect: Rect): boolean {
  const read = readArea(rect);
  if (read === null) {
    return false;
  }
  const picked: PickedArea = { id: crypto.randomUUID(), box: read.box, area: read.area, isDrawing: true };
  usePointingStore.getState().addArea(picked);
  void drawCanvasArea({ documentId: read.area.documentId, area: read.onScreen })
    .catch(() => null)
    .then((picture) => usePointingStore.getState().setAreaPicture({ id: picked.id, picture }));
  return true;
}

/*
  A click: the whole block under it, so the picture shows the block.
*/
export function readBlockRectAt(point: { x: number; y: number }): Rect | null {
  const spot = readArea({ left: point.x - CLICK_BOX_PX / 2, top: point.y - CLICK_BOX_PX / 2, width: CLICK_BOX_PX, height: CLICK_BOX_PX });
  const block = spot?.area.blocks[0];
  const element = block === undefined || spot === null ? null : document.querySelector(`[data-document-id="${CSS.escape(spot.area.documentId)}"] :is([data-block-id="${CSS.escape(block.id)}"], [data-flock-block-id="${CSS.escape(block.id)}"])`);
  if (element === null) {
    return null;
  }
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left, top, width, height };
}

export function toRect({ from, to }: { from: { x: number; y: number }; to: { x: number; y: number } }): Rect {
  return { left: Math.min(from.x, to.x), top: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) };
}

function AreaPicker() {
  const areas = usePointingStore((state) => state.areas);
  const [drag, setDrag] = useState<{ from: { x: number; y: number }; to: { x: number; y: number } } | null>(null);
  const [isCardOpen, setIsCardOpen] = useState(areas.length > 0);
  const [words, setWords] = useState("");
  const dragged = drag === null ? null : toRect(drag);
  const live = dragged === null ? null : readArea(dragged);
  const placed = usePlacedAreas(areas);
  const isFull = areas.length >= MAX_POINTED_AREAS;

  /*
    Areas already on the message stay: giving up here undoes what was
    picked here.
  */
  const [earlierIds] = useState(() => areas.map((picked) => picked.id));

  function cancel() {
    const { areas: current, removeArea, setMode } = usePointingStore.getState();
    current.filter((picked) => !earlierIds.includes(picked.id)).forEach((picked) => removeArea(picked.id));
    setMode("off");
  }

  /*
    What is selected would compete with the box for the word "this", and its
    toolbar would be in the picture.
  */
  useEffect(() => {
    useEditorStore.getState().selectBlock(null);
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancel();
        return;
      }
      /*
        Whatever is typed here is about the box. Without this a stray click
        would leave the words to the studio's one-key shortcuts.
      */
      const input = document.querySelector<HTMLTextAreaElement>(`#${PROMPT_INPUT_ID}`);
      if (event.target !== input && !event.metaKey && !event.ctrlKey && !event.altKey && event.key.length === 1) {
        event.stopPropagation();
        input?.focus();
      }
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function pick(rect: Rect) {
    if (pickArea(rect)) {
      setIsCardOpen(true);
    }
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || isFull || event.target !== event.currentTarget) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = { x: event.clientX, y: event.clientY };
    setDrag({ from: point, to: point });
  }

  function handlePointerUp() {
    if (dragged === null || drag === null) {
      return;
    }
    setDrag(null);
    if (Math.max(dragged.width, dragged.height) > CLICK_SLOP_PX) {
      pick(dragged);
      return;
    }
    const blockRect = readBlockRectAt(drag.from);
    if (blockRect !== null) {
      pick(blockRect);
    }
  }

  function send() {
    if (words.trim() === "" || areas.length === 0) {
      return;
    }
    sendPromptThroughComposer(words, { shouldIncludePicked: true });
    usePointingStore.getState().setMode("off");
  }

  function moveToChat() {
    handOffPromptToComposer(words, { shouldAppend: true });
    usePointingStore.getState().setMode("off");
  }

  const latest = areas.at(-1);
  const latestRect = latest === undefined ? undefined : placed[latest.id];

  return (
    <CanvasPointerLayer
      label="Drag over what you want to change"
      testId="area-pick-layer"
      onPointerDown={handlePointerDown}
      onPointerMove={(event) => {
        if (drag !== null) {
          setDrag({ ...drag, to: { x: event.clientX, y: event.clientY } });
        }
      }}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => setDrag(null)}
    >
      <div className="pointer-events-none fixed inset-0">
        {areas.map((picked, index) => {
          const rect = placed[picked.id];
          return rect === undefined ? null : <AreaBox key={picked.id} rect={rect} label={areas.length > 1 ? `${index + 1} · ${summarizeArea(picked.area)}` : summarizeArea(picked.area)} />;
        })}
        {live === null ? (
          dragged === null ? null : <AreaBox rect={dragged} label="" />
        ) : (
          <AreaBox rect={live.onScreen} label={summarizeArea(live.area)} isLive />
        )}
      </div>
      {areas.length === 0 && drag === null ? (
        <p className="pointer-events-none absolute inset-x-3 top-4 mx-auto flex w-fit items-center gap-2 rounded-2xl border bg-popover px-3.5 py-2 text-sm text-pretty shadow-lg" role="status">
          Drag over what you want to change
          <Kbd>esc</Kbd>
        </p>
      ) : null}
      {isCardOpen && areas.length > 0 && drag === null ? (
        <AreaPromptCard
          rect={latestRect ?? null}
          words={words}
          areas={areas}
          isFull={isFull}
          onWordsChange={setWords}
          onSend={send}
          onMoveToChat={moveToChat}
          onCancel={cancel}
        />
      ) : null}
    </CanvasPointerLayer>
  );
}

/*
  Where each box is now, re-read every frame because the canvas scrolls and
  zooms under it.
*/
export function usePlacedAreas(areas: PickedArea[]): Record<string, Rect> {
  const [placed, setPlaced] = useState<Record<string, Rect>>({});
  useEffect(() => {
    let frame = 0;
    let previous = "";
    function tick() {
      const next = Object.fromEntries(
        areas.flatMap((picked) => {
          const rect = placeBox({ documentId: picked.area.documentId, box: picked.box });
          return rect === null ? [] : [[picked.id, rect]];
        }),
      );
      const signature = JSON.stringify(next);
      if (signature !== previous) {
        previous = signature;
        setPlaced(next);
      }
      frame = requestAnimationFrame(tick);
    }
    tick();
    return () => cancelAnimationFrame(frame);
  }, [areas]);
  return placed;
}

export function AreaBox({ rect, label, isLive = false }: { rect: Rect; label: string; isLive?: boolean }) {
  /*
    Above the box, so it never covers what is in it, unless the box starts
    at the very top of the canvas.
  */
  const isLabelInside = rect.top - LABEL_HEIGHT_PX < readCanvasViewport().top;
  return (
    <div
      className="fixed rounded-md border-2 border-primary bg-primary/10"
      style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
      data-testid={isLive ? "area-live-box" : "area-box"}
    >
      {label === "" ? null : (
        <span className={cn(
            "absolute max-w-72 truncate rounded-md bg-primary px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-primary-foreground",
            isLabelInside ? "top-1 left-1" : "-top-6.5 -left-0.5",
          )}>{label}</span>
      )}
    </div>
  );
}

/*
  Below the box when there is room, above it when there is not, always on
  screen.
*/
export function placeCard({ rect, viewport }: { rect: Rect | null; viewport: { width: number; height: number } }): { left: number; top: number } {
  if (rect === null) {
    return { left: (viewport.width - CARD_WIDTH_PX) / 2, top: viewport.height / 3 };
  }
  const below = rect.top + rect.height + CARD_GAP_PX;
  const above = rect.top - CARD_GAP_PX - CARD_HEIGHT_PX;
  const top = below + CARD_HEIGHT_PX <= viewport.height - CARD_GAP_PX ? below : above >= CARD_GAP_PX ? above : viewport.height - CARD_HEIGHT_PX - CARD_GAP_PX;
  const left = Math.min(Math.max(rect.left, CARD_GAP_PX), viewport.width - CARD_WIDTH_PX - CARD_GAP_PX);
  return { left, top: Math.max(top, CARD_GAP_PX) };
}

function AreaPromptCard({
  rect,
  words,
  areas,
  isFull,
  onWordsChange,
  onSend,
  onMoveToChat,
  onCancel,
}: {
  rect: Rect | null;
  words: string;
  areas: PickedArea[];
  isFull: boolean;
  onWordsChange: (words: string) => void;
  onSend: () => void;
  onMoveToChat: () => void;
  onCancel: () => void;
}) {
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const count = areas.length;
  useEffect(() => {
    inputRef.current?.focus();
  }, [count]);
  return (
    <div
      role="dialog"
      aria-label="What should change here?"
      className="fixed flex cursor-auto flex-col rounded-xl border bg-popover text-popover-foreground shadow-2xl select-text"
      style={{ ...placeCard({ rect, viewport: { width: window.innerWidth, height: window.innerHeight } }), width: CARD_WIDTH_PX }}
      onPointerDown={(event) => event.stopPropagation()}
      data-testid="area-prompt-card"
    >
      <div className="flex items-start gap-1 p-1.5">
        <textarea
          ref={inputRef}
          id={PROMPT_INPUT_ID}
          value={words}
          rows={2}
          onChange={(event) => onWordsChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              onSend();
            }
          }}
          aria-label="What should change here?"
          placeholder="What should change here?"
          className="min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground"
        />
        <Button variant="ghost" size="icon-sm" aria-label="Cancel" onClick={onCancel} className="text-muted-foreground">
          <XIcon />
        </Button>
      </div>
      <div className="flex items-center justify-between gap-2 border-t p-1.5 pl-3">
        <span className="truncate text-xs text-muted-foreground">{isFull ? `${MAX_POINTED_AREAS} areas is the most` : "Drag again to add another area"}</span>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button variant="ghost" size="sm" onClick={onMoveToChat}>
            Open in chat
          </Button>
          <Button size="icon-sm" aria-label="Send" disabled={words.trim() === ""} onClick={onSend}>
            <ArrowUpIcon />
          </Button>
        </div>
      </div>
    </div>
  );
}
