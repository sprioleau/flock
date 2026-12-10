"use client";

import {
  getShapeCropAspect,
  IMAGE_SHAPE_PRESET_CORNERS,
  resolveFocalPoint,
  resolveImageShapeCss,
  type ImageBlock,
  type ImageShapeCorners,
  type ImageShapePresetCorner,
} from "@flock/email-sdk";
import { RotateCcw, RotateCw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  cornerShapePatch,
  getCanRotateShape,
  getShapeRotation,
  getShownShapeCorners,
  presetShapePatch,
  resetShapePatch,
  rotateShapePatch,
  type ImageShapeChoice,
  type ImageShapePatch,
  type ShapeSizing,
} from "./image-shape-editing";
import { useEndCoalescing } from "./usePanelDispatch";

/*
  ---------------------------------------------------------------------------
  Image shape: presets, a quarter-turn button and a slider per corner
  ---------------------------------------------------------------------------

  Laid out like the section divider editor: a live preview on top, the
  presets as one icon row, a single-click turn, then sliders. Each slider
  is one corner's roundness, placed where that corner is (top-left slider
  top left), and every movement redraws the canvas at once; the store
  coalesces the drag into one undo step. Moving a slider turns the preset
  into "Custom"; picking a preset again (or Reset) puts its own corners
  back. The rendering behind it is CSS border-radius (see the SDK's
  render/image-shape), so what the preview shows is what the email shows.
*/

/*
  "rectangle" is the absence of a shape: the image keeps its corner radius.
*/
export const IMAGE_SHAPE_OPTIONS: ReadonlyArray<{ value: ImageShapeChoice; label: string }> = [
  { value: "rectangle", label: "Rectangle" },
  { value: "circle", label: "Circle" },
  { value: "pill", label: "Pill" },
  { value: "arch-top", label: "Arch on top" },
  { value: "arch-bottom", label: "Arch on bottom" },
  { value: "leaf", label: "Leaf" },
  { value: "leaf-mirrored", label: "Leaf, mirrored" },
  { value: "tab", label: "Tab (one round corner)" },
  { value: "drop", label: "Drop" },
  { value: "soft", label: "Soft corners" },
];

/*
  Each icon draws the cut on the frame it is shown on (square, 4:5 for the
  arches, landscape for the pill), with the corners scaled down together
  the way CSS does when two of them overrun an edge.
*/
const ICON_FRAMES: Record<ImageShapeChoice, { width: number; height: number }> = {
  rectangle: { width: 15, height: 12 },
  circle: { width: 14, height: 14 },
  pill: { width: 16, height: 9 },
  "arch-top": { width: 12, height: 15 },
  "arch-bottom": { width: 12, height: 15 },
  leaf: { width: 14, height: 14 },
  "leaf-mirrored": { width: 14, height: 14 },
  tab: { width: 14, height: 14 },
  drop: { width: 14, height: 14 },
  soft: { width: 14, height: 14 },
};

const ICON_CORNER_RADIUS = 1.5;

export function buildShapeIconPath({
  width,
  height,
  corners,
}: {
  width: number;
  height: number;
  corners: readonly [ImageShapePresetCorner, ImageShapePresetCorner, ImageShapePresetCorner, ImageShapePresetCorner];
}): string {
  const half = Math.min(width, height) / 2;
  const raw = corners.map((corner) => (corner === "corner" ? ICON_CORNER_RADIUS : (corner / 100) * half));
  const [tl, tr, br, bl] = raw as [number, number, number, number];
  const scale = Math.min(
    1,
    width / Math.max(tl + tr, 1e-6),
    width / Math.max(bl + br, 1e-6),
    height / Math.max(tl + bl, 1e-6),
    height / Math.max(tr + br, 1e-6),
  );
  const [a, b, c, d] = [tl * scale, tr * scale, br * scale, bl * scale];
  const x = (20 - width) / 2;
  const y = (20 - height) / 2;
  const n = (value: number) => Math.round(value * 100) / 100;
  return [
    `M${n(x + a)} ${n(y)}`,
    `H${n(x + width - b)}`,
    `A${n(b)} ${n(b)} 0 0 1 ${n(x + width)} ${n(y + b)}`,
    `V${n(y + height - c)}`,
    `A${n(c)} ${n(c)} 0 0 1 ${n(x + width - c)} ${n(y + height)}`,
    `H${n(x + d)}`,
    `A${n(d)} ${n(d)} 0 0 1 ${n(x)} ${n(y + height - d)}`,
    `V${n(y + a)}`,
    `A${n(a)} ${n(a)} 0 0 1 ${n(x + a)} ${n(y)}`,
    "Z",
  ].join("");
}

function ShapeIcon({ choice }: { choice: ImageShapeChoice }) {
  const corners =
    choice === "rectangle" ? (["corner", "corner", "corner", "corner"] as const) : IMAGE_SHAPE_PRESET_CORNERS[choice];
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="size-5">
      <path d={buildShapeIconPath({ ...ICON_FRAMES[choice], corners })} />
    </svg>
  );
}

/*
  The image itself, cut to the shape, at thumbnail size. The corners are
  the renderer's own, worked out at the preview's width (a corner radius in
  px is scaled down with it), so the thumbnail is the canvas in miniature.
*/
const PREVIEW_MAX_WIDTH = 224;
const PREVIEW_MAX_HEIGHT = 112;

function ShapePreview({ properties, sizing }: { properties: ImageBlock["properties"]; sizing: ShapeSizing }) {
  const [naturalRatio, setNaturalRatio] = useState<number | null>(null);
  const frameRatio = getShapeCropAspect(properties)?.ratio ?? naturalRatio ?? 4 / 3;
  const width = Math.round(Math.min(PREVIEW_MAX_WIDTH, PREVIEW_MAX_HEIGHT * frameRatio));
  const height = Math.round(width / frameRatio);
  const scale = width / Math.max(sizing.displayWidth, 1);
  const borderRadius = resolveImageShapeCss({
    properties,
    cornerRadius: sizing.cornerRadius * scale,
    displayWidth: width,
  });
  const focalPoint = resolveFocalPoint(properties);
  return (
    <div
      className="flex h-32 items-center justify-center rounded-md border bg-muted/60"
      data-slot="shape-preview"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a thumbnail of the block's own image */}
      <img
        src={properties.src}
        alt=""
        aria-hidden
        onLoad={(event) => {
          const image = event.currentTarget;
          if (image.naturalWidth > 0 && image.naturalHeight > 0) {
            setNaturalRatio(image.naturalWidth / image.naturalHeight);
          }
        }}
        style={{
          width,
          height,
          objectFit: "cover",
          objectPosition: `${focalPoint.x * 100}% ${focalPoint.y * 100}%`,
          ...(borderRadius !== undefined ? { borderRadius } : {}),
        }}
        className="block bg-background shadow-sm"
      />
    </div>
  );
}

const CORNER_SLIDERS: ReadonlyArray<{ corner: keyof ImageShapeCorners; label: string }> = [
  { corner: "topLeft", label: "Top left" },
  { corner: "topRight", label: "Top right" },
  { corner: "bottomLeft", label: "Bottom left" },
  { corner: "bottomRight", label: "Bottom right" },
];

function CornerSlider({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  const endCoalescing = useEndCoalescing();
  return (
    <div className="space-y-0.5" data-slot="shape-corner">
      <div className="flex h-5 items-center justify-between gap-2 text-xs">
        <p className="font-medium text-muted-foreground">{label}</p>
        <span className="tabular-nums text-foreground">{value}%</span>
      </div>
      <Slider
        value={value}
        min={0}
        max={100}
        step={1}
        aria-label={`${label} corner roundness`}
        aria-valuetext={`${value}%`}
        onValueChange={(next) => onChange(next as number)}
        onValueCommitted={() => endCoalescing()}
      />
    </div>
  );
}

export interface ImageShapeFieldProps {
  label: string;
  properties: ImageBlock["properties"];
  sizing: ShapeSizing;
  helpText?: string;
  onCommit: (patch: ImageShapePatch) => void;
}

export function ImageShapeField({ label, properties, sizing, helpText, onCommit }: ImageShapeFieldProps) {
  const endCoalescing = useEndCoalescing();
  const base: ImageShapeChoice = properties.shape ?? "rectangle";
  const isCustom = properties.shapeCorners !== undefined;
  const corners = getShownShapeCorners(properties, sizing);
  const rotation = getShapeRotation(properties);
  const canRotate = getCanRotateShape(properties);
  const baseLabel = IMAGE_SHAPE_OPTIONS.find((option) => option.value === base)?.label ?? "Rectangle";

  function commitOnce(patch: ImageShapePatch) {
    onCommit(patch);
    endCoalescing();
  }

  return (
    <div className="space-y-2.5" data-slot="panel-field" data-testid="image-shape-field">
      <div className="flex h-5 items-center justify-between gap-2">
        <p title={helpText} className="text-xs font-medium text-muted-foreground">
          {label}
        </p>
        <span className="text-xs text-muted-foreground" data-slot="shape-name">
          {isCustom ? `Custom (from ${baseLabel.toLowerCase()})` : baseLabel}
        </span>
      </div>
      <ShapePreview properties={properties} sizing={sizing} />
      <ToggleGroup
        aria-label={label}
        variant="outline"
        spacing={1}
        className="grid w-full grid-cols-5"
        value={isCustom ? [] : [base]}
        onValueChange={(groupValue: string[]) => {
          /*
            Pressing the active preset again leaves it pressed: a shape is
            always chosen, and "Rectangle" is the way back. While the shape
            is custom nothing is pressed, so pressing its preset resets it.
          */
          const next = IMAGE_SHAPE_OPTIONS.find((option) => option.value === groupValue[0]);
          if (next !== undefined) {
            commitOnce(next.value === base ? resetShapePatch(properties) : presetShapePatch(next.value));
          }
        }}
      >
        {IMAGE_SHAPE_OPTIONS.map((option) => (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            aria-label={option.label}
            title={option.label}
            size="sm"
            className="w-full"
          >
            <ShapeIcon choice={option.value} />
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          className="flex-1 gap-1.5"
          disabled={!canRotate}
          title="Turn the shape a quarter clockwise (the photo stays upright)"
          onClick={() => commitOnce(rotateShapePatch(properties))}
        >
          <RotateCw className="size-4" aria-hidden />
          Rotate 90°
          <span className="ml-auto tabular-nums text-muted-foreground" data-slot="shape-rotation">
            {rotation}°
          </span>
        </Button>
        {isCustom && (
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            title={`Back to the ${baseLabel.toLowerCase()} preset's own corners`}
            onClick={() => commitOnce(resetShapePatch(properties))}
          >
            <RotateCcw className="size-4" aria-hidden />
            Reset
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-2" role="group" aria-label="Corner roundness">
        {CORNER_SLIDERS.map(({ corner, label: cornerLabel }) => (
          <CornerSlider
            key={corner}
            label={cornerLabel}
            value={corners[corner]}
            onChange={(value) => onCommit(cornerShapePatch({ properties, corner, value, sizing }))}
          />
        ))}
      </div>
    </div>
  );
}
