"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { getCorners, getLayersFrame, isInside, rotatePoint, scaleLayers, toHalfTurn, turnLayers, type LayersFrame, type Point } from "@/lib/graphics/layers/geometry";
import { describeLayeredArt, type ArtLayer, type LayeredArt } from "@/lib/graphics/layers/recipe";
import type { LayerFonts } from "@/lib/graphics/layers/text";
import { cn } from "@/lib/utils";
import { CHECKERBOARD_BACKGROUND } from "@/components/studio/property-panel/ColorSwatchSections";
import { getGroupIds, replaceLayers } from "./layer-edits";
import { LayeredPicture } from "./LayeredPicture";

/*
  The picture with handles on it: drag a layer to move it, a corner to
  resize it and the round handle to tilt it. Everything here also has a
  field in the panel or a key.
*/

interface Handle {
  id: string;
  x: -1 | 0 | 1;
  y: -1 | 0 | 1;
  cursor: string;
}

const CORNERS: Handle[] = [
  { id: "nw", x: -1, y: -1, cursor: "nwse-resize" },
  { id: "ne", x: 1, y: -1, cursor: "nesw-resize" },
  { id: "se", x: 1, y: 1, cursor: "nwse-resize" },
  { id: "sw", x: -1, y: 1, cursor: "nesw-resize" },
];
const SIDES: Handle[] = [
  { id: "e", x: 1, y: 0, cursor: "ew-resize" },
  { id: "w", x: -1, y: 0, cursor: "ew-resize" },
];
const ENDS: Handle[] = [
  { id: "n", x: 0, y: -1, cursor: "ns-resize" },
  { id: "s", x: 0, y: 1, cursor: "ns-resize" },
];

const DRAG_THRESHOLD = 3;
const SNAP_DISTANCE = 5;
const MIN_LAYER_SIDE = 4;
const MIN_TEXT_SIZE = 6;
const MAX_TEXT_SIZE = 400;
const MAX_ZOOM = 1.75;
const DESK_PADDING = 88;

type DragKind = { type: "move" } | { type: "turn" } | { type: "resize"; handle: Handle };

interface Drag {
  pointerId: number;
  kind: DragKind;
  start: Point;
  frame: LayersFrame;
  layers: ArtLayer[];
  hasMoved: boolean;
}

interface Guide {
  axis: "x" | "y";
  at: number;
}

export interface LayerStageProps {
  art: LayeredArt;
  fonts: LayerFonts;
  selectedIds: readonly string[];
  onSelect: (ids: string[]) => void;
  onChange: (art: LayeredArt, key: string) => void;
  onSettle: () => void;
  /*
    A double-click on words, to go and type them.
  */
  onEditText: () => void;
}

function getSnap({ frame, by, art, distance }: { frame: LayersFrame; by: Point; art: LayeredArt; distance: number }): { by: Point; guides: Guide[] } {
  const corners = getCorners({ x: frame.centerX - frame.width / 2, y: frame.centerY - frame.height / 2, width: frame.width, height: frame.height, rotation: frame.rotation });
  const next = { ...by };
  const guides: Guide[] = [];
  for (const axis of ["x", "y"] as const) {
    const values = corners.map((corner) => corner[axis]);
    const [low, high] = [Math.min(...values), Math.max(...values)];
    const size = axis === "x" ? art.width : art.height;
    const target = [
      { from: (low + high) / 2, to: size / 2 },
      { from: low, to: 0 },
      { from: high, to: size },
    ].find(({ from, to }) => Math.abs(from + by[axis] - to) < distance);
    if (target !== undefined) {
      next[axis] = target.to - target.from;
      guides.push({ axis, at: target.to });
    }
  }
  return { by: next, guides };
}

function resize({ drag, handle, point, isKeepingShape }: { drag: Drag; handle: Handle; point: Point; isKeepingShape: boolean }): ArtLayer[] {
  const { frame, layers, start } = drag;
  const local = rotatePoint({ x: point.x - start.x, y: point.y - start.y }, -frame.rotation);
  const only = layers.length === 1 ? layers[0]! : null;
  let scaleX = handle.x === 0 ? 1 : Math.max(MIN_LAYER_SIDE / frame.width, (frame.width + handle.x * local.x) / frame.width);
  let scaleY = handle.y === 0 ? 1 : Math.max(MIN_LAYER_SIDE / frame.height, (frame.height + handle.y * local.y) / frame.height);
  const isCorner = handle.x !== 0 && handle.y !== 0;
  /*
    A single shape stretches freely. Words, photos and groups keep their
    proportions from a corner.
  */
  if (isCorner && (only?.type !== "shape" || isKeepingShape)) {
    let scale = Math.max(scaleX, scaleY);
    for (const layer of layers) {
      if (layer.type === "text") {
        scale = Math.min(MAX_TEXT_SIZE / layer.size, Math.max(MIN_TEXT_SIZE / layer.size, scale));
      }
    }
    scaleX = scale;
    scaleY = scale;
  }
  return scaleLayers({ layers, frame, scaleX, scaleY, anchor: { x: -handle.x, y: -handle.y } }).map((layer) =>
    layer.type === "text" && isCorner
      ? { ...layer, size: Math.round(layer.size * scaleX * 10) / 10, letterSpacing: Math.max(-20, Math.min(60, Math.round(layer.letterSpacing * scaleX * 10) / 10)) }
      : layer,
  );
}

export function LayerStage({ art, fonts, selectedIds, onSelect, onChange, onSettle, onEditText }: LayerStageProps) {
  const deskRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [desk, setDesk] = useState({ width: 0, height: 0 });
  const [guides, setGuides] = useState<Guide[]>([]);
  const [tip, setTip] = useState<string | null>(null);

  useEffect(() => {
    const element = deskRef.current;
    if (element === null) {
      return;
    }
    const observer = new ResizeObserver(([entry]) => setDesk({ width: entry!.contentRect.width, height: entry!.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const scale = Math.max(0.05, Math.min(MAX_ZOOM, (desk.width - DESK_PADDING) / art.width, (desk.height - DESK_PADDING) / art.height));
  const selected = art.layers.filter((layer) => selectedIds.includes(layer.id));
  const frame = getLayersFrame(selected);
  const isLocked = selected.some((layer) => layer.isLocked);
  const only = selected.length === 1 ? selected[0]! : null;
  const handles = isLocked ? [] : [...CORNERS, ...(only === null ? [] : SIDES), ...(only === null || only.type === "text" ? [] : ENDS)];

  function toPoint(event: PointerEvent): Point {
    const box = stageRef.current!.getBoundingClientRect();
    return { x: (event.clientX - box.left) / scale, y: (event.clientY - box.top) / scale };
  }

  function findLayer(point: Point): ArtLayer | undefined {
    return art.layers.findLast((layer) => !layer.isHidden && !layer.isLocked && isInside({ box: layer, point }));
  }

  function begin({ event, kind, layers }: { event: PointerEvent; kind: DragKind; layers: ArtLayer[] }) {
    const start = getLayersFrame(layers);
    if (start === null) {
      return;
    }
    stageRef.current!.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, kind, start: toPoint(event), frame: start, layers, hasMoved: false };
  }

  function press(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) {
      return;
    }
    const handleId = (event.target as Element).getAttribute("data-handle");
    if (handleId !== null) {
      const handle = handles.find(({ id }) => id === handleId);
      begin({ event, kind: handle === undefined ? { type: "turn" } : { type: "resize", handle }, layers: selected });
      return;
    }
    const layer = findLayer(toPoint(event));
    if (layer === undefined) {
      onSelect([]);
      return;
    }
    const group = getGroupIds({ art, id: layer.id });
    let ids = selectedIds.includes(layer.id) ? [...selectedIds] : group;
    if (event.shiftKey) {
      ids = group.every((id) => selectedIds.includes(id)) ? selectedIds.filter((id) => !group.includes(id)) : [...new Set([...selectedIds, ...group])];
    }
    onSelect(ids);
    begin({ event, kind: { type: "move" }, layers: art.layers.filter(({ id }) => ids.includes(id)) });
  }

  function drag(event: PointerEvent<HTMLDivElement>) {
    const current = dragRef.current;
    if (current === null || current.pointerId !== event.pointerId) {
      return;
    }
    const point = toPoint(event);
    const by = { x: point.x - current.start.x, y: point.y - current.start.y };
    if (!current.hasMoved && Math.hypot(by.x, by.y) * scale < DRAG_THRESHOLD) {
      return;
    }
    current.hasMoved = true;
    if (current.kind.type === "move") {
      if (event.shiftKey) {
        by[Math.abs(by.x) > Math.abs(by.y) ? "y" : "x"] = 0;
      }
      const snap = event.altKey ? { by, guides: [] } : getSnap({ frame: current.frame, by, art, distance: SNAP_DISTANCE / scale });
      setGuides(snap.guides);
      onChange(replaceLayers({ art, layers: current.layers.map((layer) => ({ ...layer, x: layer.x + snap.by.x, y: layer.y + snap.by.y })) }), "drag");
      return;
    }
    if (current.kind.type === "turn") {
      const pointed = (Math.atan2(point.y - current.frame.centerY, point.x - current.frame.centerX) * 180) / Math.PI + 90;
      const wanted = toHalfTurn(pointed);
      const angle = event.shiftKey ? Math.round(wanted / 15) * 15 : Math.abs(wanted) < 1 ? 0 : Math.round(wanted * 2) / 2;
      setTip(`${angle}°`);
      onChange(replaceLayers({ art, layers: turnLayers({ layers: current.layers, frame: current.frame, degrees: angle - current.frame.rotation }) }), "drag");
      return;
    }
    const layers = resize({ drag: current, handle: current.kind.handle, point, isKeepingShape: event.shiftKey });
    const size = getLayersFrame(layers)!;
    setTip(`${Math.round(size.width)} × ${Math.round(size.height)}`);
    onChange(replaceLayers({ art, layers }), "drag");
  }

  function release() {
    if (dragRef.current === null) {
      return;
    }
    dragRef.current = null;
    setGuides([]);
    setTip(null);
    onSettle();
  }

  function openLayer(event: React.MouseEvent<HTMLDivElement>) {
    const box = stageRef.current!.getBoundingClientRect();
    const layer = findLayer({ x: (event.clientX - box.left) / scale, y: (event.clientY - box.top) / scale });
    if (layer === undefined) {
      return;
    }
    onSelect([layer.id]);
    if (layer.type === "text") {
      onEditText();
    }
  }

  function nudge(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 10 : 1;
    const direction = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (direction === undefined || selected.length === 0 || isLocked) {
      return;
    }
    event.preventDefault();
    onChange(replaceLayers({ art, layers: selected.map((layer) => ({ ...layer, x: layer.x + direction[0]!, y: layer.y + direction[1]! })) }), `nudge-${selectedIds.join()}`);
  }

  const words = describeLayeredArt(art);
  return (
    <div
      ref={deskRef}
      className="relative flex min-h-80 flex-1 items-center justify-center overflow-hidden lg:min-h-0"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          onSelect([]);
        }
      }}
    >
      {desk.width === 0 ? null : (
        <div
          ref={stageRef}
          role="application"
          aria-label={`${words === "" ? "The picture." : `The picture says: ${words}.`} Pick a layer in the list, then use the arrow keys to move it.`}
          tabIndex={0}
          onPointerDown={press}
          onPointerMove={drag}
          onPointerUp={release}
          onPointerCancel={release}
          onDoubleClick={openLayer}
          onKeyDown={nudge}
          className={cn("relative shrink-0 touch-none rounded-xs ring-1 ring-foreground/15 outline-none focus-visible:ring-2 focus-visible:ring-ring", selected.length > 0 && !isLocked && "cursor-move")}
          style={{ width: art.width * scale, height: art.height * scale, background: art.background === "transparent" ? CHECKERBOARD_BACKGROUND : undefined }}
          data-testid="layer-stage"
        >
          <LayeredPicture art={art} fonts={fonts} className="absolute inset-0" />
          <svg className="pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden>
            {guides.map(({ axis, at }) => (
              <line
                key={axis}
                className="stroke-primary"
                strokeDasharray="4 3"
                {...(axis === "x" ? { x1: at * scale, x2: at * scale, y1: 0, y2: "100%" } : { y1: at * scale, y2: at * scale, x1: 0, x2: "100%" })}
              />
            ))}
            {frame === null ? null : (
              <g transform={`translate(${frame.centerX * scale} ${frame.centerY * scale}) rotate(${frame.rotation})`}>
                <rect x={(-frame.width * scale) / 2} y={(-frame.height * scale) / 2} width={frame.width * scale} height={frame.height * scale} className="fill-none stroke-primary" strokeWidth={1.5} />
                {isLocked ? null : (
                  <>
                    <line x1={0} x2={0} y1={(-frame.height * scale) / 2} y2={(-frame.height * scale) / 2 - 22} className="stroke-primary" strokeWidth={1.5} />
                    <circle data-handle="turn" cx={0} cy={(-frame.height * scale) / 2 - 26} r={7} className="pointer-events-auto cursor-grab fill-background stroke-primary" strokeWidth={1.5} />
                  </>
                )}
                {/*
                  Fingers get a bigger, invisible target under each handle.
                */}
                {isLocked ? null : <circle data-handle="turn" cx={0} cy={(-frame.height * scale) / 2 - 26} r={20} className="pointer-events-auto hidden fill-transparent pointer-coarse:block" />}
                {handles.map((handle) => (
                  <circle
                    key={`${handle.id}-touch`}
                    data-handle={handle.id}
                    cx={(handle.x * frame.width * scale) / 2}
                    cy={(handle.y * frame.height * scale) / 2}
                    r={18}
                    className="pointer-events-auto hidden fill-transparent pointer-coarse:block"
                  />
                ))}
                {handles.map((handle) => (
                  <rect
                    key={handle.id}
                    data-handle={handle.id}
                    x={(handle.x * frame.width * scale) / 2 - 5}
                    y={(handle.y * frame.height * scale) / 2 - 5}
                    width={10}
                    height={10}
                    rx={2}
                    style={{ cursor: handle.cursor }}
                    className="pointer-events-auto fill-background stroke-primary"
                    strokeWidth={1.5}
                  />
                ))}
              </g>
            )}
          </svg>
          {tip === null ? null : (
            <span className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-md bg-foreground px-2 py-1 text-xs font-medium text-background tabular-nums">{tip}</span>
          )}
        </div>
      )}
    </div>
  );
}
