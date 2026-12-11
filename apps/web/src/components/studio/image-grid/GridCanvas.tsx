"use client";

import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type PointerEvent } from "react";
import { Columns2Icon, ImagePlusIcon, Rows2Icon, SquareSplitHorizontalIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { cn } from "@/lib/utils";
import {
  canMergeCell,
  canSplitCell,
  resizeCells,
  resizeTracks,
  type GridCellAddress,
  type GridImage,
  type ImageGrid,
} from "@/lib/image-grid/grid-model";
import { layoutGrid, minShareForSpan, type GridStyle, type Rect } from "@/lib/image-grid/grid-geometry";

/*
  The grid itself, drawn at the email's width and scaled to fit its box.

  Lines between photos are handles: hovering the grid fades them all in so
  it reads as adjustable, a line under the pointer turns solid with a grip,
  and the cursor says which way it moves (east-west for an upright line,
  north-south for a level one). A dot where two lines meet moves both.
  Arrow keys nudge a focused line.

  Photos swap by dragging one onto another, and a library thumbnail dropped
  on a cell fills it. Clicking a photo selects it; its toolbar splits it in
  half, merges it with its neighbour or clears it.
*/

export const GRID_DRAG_MIME = "application/x-flock-grid-cell";
export const ASSET_DRAG_MIME = "application/x-flock-grid-asset";

/*
  Narrowest a drag may leave any photo, in email pixels.
*/
const MIN_CELL_PIXELS = 48;
/*
  A line is at least this wide to grab, in screen pixels, however thin it
  is drawn.
*/
const MIN_HANDLE_PIXELS = 12;
const NUDGE_PIXELS = 4;

type DragTarget =
  | { kind: "track"; boundaryIndex: number; axis: "x" | "y" }
  | { kind: "cell"; trackIndex: number; boundaryIndex: number; axis: "x" | "y" }
  | { kind: "junction"; trackBoundaryIndex: number; trackIndex: number; cellBoundaryIndex: number };

interface DragState {
  target: DragTarget;
  startX: number;
  startY: number;
  startGrid: ImageGrid;
  key: string;
}

function percentRect({ rect, width, height }: { rect: Rect; width: number; height: number }): CSSProperties {
  return {
    left: `${(rect.x / width) * 100}%`,
    top: `${(rect.y / height) * 100}%`,
    width: `${(rect.width / width) * 100}%`,
    height: `${(rect.height / height) * 100}%`,
  };
}

function readCellAddress(event: DragEvent): GridCellAddress | null {
  const raw = event.dataTransfer.getData(GRID_DRAG_MIME);
  if (raw === "") {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as GridCellAddress;
    return typeof parsed.trackIndex === "number" && typeof parsed.cellIndex === "number" ? parsed : null;
  } catch {
    return null;
  }
}

function readAsset(event: DragEvent): GridImage | null {
  const raw = event.dataTransfer.getData(ASSET_DRAG_MIME);
  if (raw === "") {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as GridImage;
    return typeof parsed.url === "string" ? parsed : null;
  } catch {
    return null;
  }
}

export function GridCanvas({
  grid,
  style,
  width,
  height,
  backgroundColor,
  selected,
  onSelect,
  onGridChange,
  onGestureEnd,
  onSwap,
  onDropImage,
  onSplit,
  onMerge,
  onClear,
}: {
  grid: ImageGrid;
  style: GridStyle;
  width: number;
  height: number;
  backgroundColor: string;
  selected: GridCellAddress | null;
  onSelect: (address: GridCellAddress | null) => void;
  /*
    Live updates while a line is dragged; onGestureEnd closes the gesture
    so it undoes as one step.
  */
  onGridChange: (grid: ImageGrid) => void;
  onGestureEnd: () => void;
  onSwap: (from: GridCellAddress, to: GridCellAddress) => void;
  onDropImage: (address: GridCellAddress, image: GridImage) => void;
  onSplit: (address: GridCellAddress) => void;
  onMerge: (address: GridCellAddress) => void;
  onClear: (address: GridCellAddress) => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const layout = layoutGrid({ grid, style, width, height });

  /*
    Screen pixels per email pixel: drags arrive in screen pixels.
  */
  useEffect(() => {
    const frame = frameRef.current;
    if (frame === null) {
      return;
    }
    const observer = new ResizeObserver(() => setScale(frame.getBoundingClientRect().width / width));
    observer.observe(frame);
    return () => observer.disconnect();
  }, [width]);

  const handleThickness = Math.max(style.gap, MIN_HANDLE_PIXELS / Math.max(scale, 0.01));
  const minCellShare = (span: number) => minShareForSpan(span, MIN_CELL_PIXELS);

  function apply({ target, base, dx, dy }: { target: DragTarget; base: ImageGrid; dx: number; dy: number }): ImageGrid {
    const baseLayout = layoutGrid({ grid: base, style, width, height });
    const trackAxis = base.orientation === "columns" ? "x" : "y";
    const cellAxis = trackAxis === "x" ? "y" : "x";
    const along = (axis: "x" | "y") => (axis === "x" ? dx : dy);
    if (target.kind === "track") {
      return resizeTracks({
        grid: base,
        boundaryIndex: target.boundaryIndex,
        delta: along(target.axis) / baseLayout.trackSpan,
        minShare: minCellShare(baseLayout.trackSpan),
      });
    }
    if (target.kind === "cell") {
      const span = baseLayout.cellSpans[target.trackIndex] ?? 1;
      return resizeCells({
        grid: base,
        trackIndex: target.trackIndex,
        boundaryIndex: target.boundaryIndex,
        delta: along(target.axis) / span,
        minShare: minCellShare(span),
      });
    }
    const span = baseLayout.cellSpans[target.trackIndex] ?? 1;
    const tracksMoved = resizeTracks({
      grid: base,
      boundaryIndex: target.trackBoundaryIndex,
      delta: along(trackAxis) / baseLayout.trackSpan,
      minShare: minCellShare(baseLayout.trackSpan),
    });
    return resizeCells({
      grid: tracksMoved,
      trackIndex: target.trackIndex,
      boundaryIndex: target.cellBoundaryIndex,
      delta: along(cellAxis) / span,
      minShare: minCellShare(span),
    });
  }

  function startDrag({ event, target, key }: { event: PointerEvent<HTMLElement>; target: DragTarget; key: string }) {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ target, startX: event.clientX, startY: event.clientY, startGrid: grid, key });
  }

  function moveDrag(event: PointerEvent<HTMLElement>) {
    if (drag === null) {
      return;
    }
    const dx = (event.clientX - drag.startX) / scale;
    const dy = (event.clientY - drag.startY) / scale;
    onGridChange(apply({ target: drag.target, base: drag.startGrid, dx, dy }));
  }

  function endDrag() {
    if (drag !== null) {
      setDrag(null);
      onGestureEnd();
    }
  }

  function nudge(event: KeyboardEvent<HTMLElement>, target: DragTarget) {
    const axis = target.kind === "junction" ? null : target.axis;
    const step = event.shiftKey ? NUDGE_PIXELS * 4 : NUDGE_PIXELS;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = moves[event.key];
    if (move === undefined || (axis === "x" && move[0] === 0) || (axis === "y" && move[1] === 0)) {
      return;
    }
    event.preventDefault();
    onGridChange(apply({ target, base: grid, dx: move[0], dy: move[1] }));
    onGestureEnd();
  }

  const isDragging = drag !== null;
  const selectedLayout = selected === null
    ? null
    : layout.cells.find((cell) => cell.trackIndex === selected.trackIndex && cell.cellIndex === selected.cellIndex) ?? null;
  const splitAxis = grid.orientation === "columns" ? "rows" : "columns";

  return (
    <div
      ref={frameRef}
      data-testid="image-grid-canvas"
      data-dragging={isDragging || undefined}
      className="group/grid relative w-full touch-none select-none"
      style={{
        aspectRatio: `${width} / ${height}`,
        backgroundColor: style.lineColor ?? backgroundColor,
        borderRadius: style.padding > 0 && style.radius > 0 ? `${((style.radius + style.padding) / width) * 100}% / ${((style.radius + style.padding) / height) * 100}%` : undefined,
      }}
    >
      {layout.cells.map((cellLayout) => {
        const cell = grid.tracks[cellLayout.trackIndex]!.cells[cellLayout.cellIndex]!;
        const address = { trackIndex: cellLayout.trackIndex, cellIndex: cellLayout.cellIndex };
        const key = cell.id;
        const isSelected = selected?.trackIndex === address.trackIndex && selected.cellIndex === address.cellIndex;
        const focal = cell.image?.focalPoint ?? { x: 0.5, y: 0.5 };
        return (
          <button
            key={key}
            type="button"
            data-testid="image-grid-cell"
            aria-label={cell.image === null ? "Empty cell: drop a photo here" : `Photo: ${cell.image.alt || "untitled"}`}
            aria-pressed={isSelected}
            draggable={cell.image !== null && !isDragging}
            onClick={(event) => {
              event.stopPropagation();
              // An empty tile stays selected so a second click still asks for a photo.
              onSelect(isSelected && cell.image !== null ? null : address);
            }}
            onDragStart={(event) => {
              event.dataTransfer.setData(GRID_DRAG_MIME, JSON.stringify(address));
              event.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(event) => {
              if (event.dataTransfer.types.includes(GRID_DRAG_MIME) || event.dataTransfer.types.includes(ASSET_DRAG_MIME)) {
                event.preventDefault();
                setDropTarget(key);
              }
            }}
            onDragLeave={() => setDropTarget((current) => (current === key ? null : current))}
            onDrop={(event) => {
              event.preventDefault();
              setDropTarget(null);
              const from = readCellAddress(event);
              if (from !== null) {
                onSwap(from, address);
                return;
              }
              const image = readAsset(event);
              if (image !== null) {
                onDropImage(address, image);
              }
            }}
            className={cn(
              "absolute overflow-hidden outline-none transition-shadow focus-visible:ring-3 focus-visible:ring-ring/60",
              cell.image === null && "flex items-center justify-center bg-muted text-muted-foreground",
              isSelected && "ring-3 ring-primary ring-offset-2 ring-offset-background z-[1]",
              dropTarget === key && "ring-3 ring-primary/70",
            )}
            style={{ ...percentRect({ rect: cellLayout.rect, width, height }), borderRadius: `${style.radius * scale}px` }}
          >
            {cell.image === null ? (
              <ImagePlusIcon className="size-5" aria-hidden />
            ) : (
              /* eslint-disable-next-line @next/next/no-img-element -- library images at any origin; nothing to optimize */
              <img
                src={cell.image.url}
                alt=""
                draggable={false}
                className="pointer-events-none size-full object-cover"
                style={{ objectPosition: `${focal.x * 100}% ${focal.y * 100}%` }}
              />
            )}
          </button>
        );
      })}

      {layout.trackLines.map((line) => {
        const target: DragTarget = { kind: "track", boundaryIndex: line.boundaryIndex, axis: line.axis };
        return (
          <LineHandle
            key={`track-${line.boundaryIndex}`}
            id={`track-${line.boundaryIndex}`}
            rect={line.rect}
            axis={line.axis}
            thickness={handleThickness}
            gridWidth={width}
            gridHeight={height}
            isActive={drag?.key === `track-${line.boundaryIndex}`}
            label={line.axis === "x" ? "Drag to resize columns" : "Drag to resize rows"}
            onPointerDown={(event) => startDrag({ event, target, key: `track-${line.boundaryIndex}` })}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onKeyDown={(event) => nudge(event, target)}
          />
        );
      })}

      {layout.cellLines.map((line) => {
        const key = `cell-${line.trackIndex}-${line.boundaryIndex}`;
        const target: DragTarget = {
          kind: "cell",
          trackIndex: line.trackIndex,
          boundaryIndex: line.boundaryIndex,
          axis: line.axis,
        };
        return (
          <LineHandle
            key={key}
            id={key}
            rect={line.rect}
            axis={line.axis}
            thickness={handleThickness}
            gridWidth={width}
            gridHeight={height}
            isActive={drag?.key === key}
            label={line.axis === "x" ? "Drag to resize these photos" : "Drag to resize these photos"}
            onPointerDown={(event) => startDrag({ event, target, key })}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onKeyDown={(event) => nudge(event, target)}
          />
        );
      })}

      {layout.junctions.map((junction) => {
        const key = `junction-${junction.trackBoundaryIndex}-${junction.trackIndex}-${junction.cellBoundaryIndex}`;
        const target: DragTarget = { kind: "junction", ...junction };
        const isActive = drag?.key === key;
        return (
          <button
            key={key}
            type="button"
            data-testid="image-grid-junction"
            aria-label="Drag to move both lines"
            onPointerDown={(event) => startDrag({ event, target, key })}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onKeyDown={(event) => nudge(event, target)}
            className={cn(
              "absolute z-[3] size-4 -translate-x-1/2 -translate-y-1/2 cursor-move rounded-full border-2 border-primary bg-background shadow-sm outline-none transition-[opacity,scale]",
              "opacity-0 group-hover/grid:opacity-90 hover:scale-125 hover:opacity-100 focus-visible:scale-125 focus-visible:opacity-100",
              isActive && "scale-125 opacity-100",
              isDragging && !isActive && "opacity-0 group-hover/grid:opacity-0",
            )}
            style={{ left: `${(junction.x / width) * 100}%`, top: `${(junction.y / height) * 100}%` }}
          />
        );
      })}

      {selectedLayout !== null && selected !== null && !isDragging && (
        <div
          className="absolute z-[4] flex -translate-x-1/2 -translate-y-[calc(100%+0.5rem)] items-center gap-0.5 rounded-lg border bg-popover p-0.5 text-popover-foreground shadow-md"
          style={{
            left: `${((selectedLayout.rect.x + selectedLayout.rect.width / 2) / width) * 100}%`,
            top: `${(selectedLayout.rect.y / height) * 100}%`,
          }}
          data-testid="image-grid-cell-toolbar"
          onClick={(event) => event.stopPropagation()}
        >
          <IconButtonTooltip label={splitAxis === "rows" ? "Split in half (top and bottom)" : "Split in half (side by side)"} delay={100}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Split in half"
              disabled={!canSplitCell(grid, selected)}
              onClick={() => onSplit(selected)}
            >
              {splitAxis === "rows" ? <Rows2Icon /> : <Columns2Icon />}
            </Button>
          </IconButtonTooltip>
          <IconButtonTooltip label="Merge with neighbor" delay={100}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Merge with neighbor"
              disabled={!canMergeCell(grid, selected)}
              onClick={() => onMerge(selected)}
            >
              <SquareSplitHorizontalIcon className={splitAxis === "rows" ? "rotate-90" : undefined} />
            </Button>
          </IconButtonTooltip>
          <IconButtonTooltip label="Remove photo" delay={100}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Remove photo"
              disabled={grid.tracks[selected.trackIndex]?.cells[selected.cellIndex]?.image == null}
              onClick={() => onClear(selected)}
            >
              <Trash2Icon />
            </Button>
          </IconButtonTooltip>
        </div>
      )}
    </div>
  );
}

function LineHandle({
  id,
  rect,
  axis,
  thickness,
  gridWidth,
  gridHeight,
  isActive,
  label,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onKeyDown,
}: {
  id: string;
  rect: Rect;
  axis: "x" | "y";
  thickness: number;
  gridWidth: number;
  gridHeight: number;
  isActive: boolean;
  label: string;
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  /*
    Widen the grab area around the drawn gap, centred on it.
  */
  const hit: Rect =
    axis === "x"
      ? { x: rect.x + rect.width / 2 - thickness / 2, y: rect.y, width: thickness, height: rect.height }
      : { x: rect.x, y: rect.y + rect.height / 2 - thickness / 2, width: rect.width, height: thickness };
  return (
    <button
      type="button"
      data-testid="image-grid-line"
      data-line={id}
      data-axis={axis}
      aria-label={label}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      className={cn(
        "group/line absolute z-[2] outline-none",
        axis === "x" ? "cursor-ew-resize" : "cursor-ns-resize",
      )}
      style={percentRect({ rect: hit, width: gridWidth, height: gridHeight })}
    >
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute rounded-full bg-primary opacity-0 transition-opacity",
          "group-hover/grid:opacity-30 group-hover/line:opacity-100 group-focus-visible/line:opacity-100",
          axis === "x" ? "inset-y-0 left-1/2 w-0.5 -translate-x-1/2" : "inset-x-0 top-1/2 h-0.5 -translate-y-1/2",
          isActive && "opacity-100 group-hover/grid:opacity-100",
        )}
      />
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] border-primary bg-background opacity-0 shadow-sm transition-opacity",
          "group-hover/line:opacity-100 group-focus-visible/line:opacity-100",
          axis === "x" ? "h-7 w-2" : "h-2 w-7",
          isActive && "opacity-100",
        )}
      />
    </button>
  );
}
