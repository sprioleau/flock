"use client";

import {
  DEFAULT_DIVIDER_COUNT_BY_SHAPE,
  DEFAULT_DIVIDER_DEPTH_BY_SHAPE,
  describeDivider,
  DIVIDER_COUNT_RANGE,
  DIVIDER_DEPTH_RANGE,
  DIVIDER_LINE_WIDTH_RANGE,
  DIVIDER_ROUNDNESS_RANGE,
  getDividerAngleDegrees,
  getDividerDepthForAngle,
  normalizeHexColor,
  type DividerShape,
  type DividerSpec,
} from "@flock/email-sdk";
import { ArrowDownUp, FlipHorizontal2, Loader2, Paintbrush, Pipette } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { toast } from "@/components/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PanelSectionHeading } from "@/components/studio/PanelSectionHeading";
import {
  buildApplyStyleEverywhereOps,
  buildDividerSvgDataUri,
  buildWriteDividerOps,
  countDividers,
  getDividerPhotoSide,
  matchDividerToSeam,
  withCutsInto,
  type DividerSeam,
} from "@/lib/dividers/divider-editing";
import { useEditorStore } from "@/lib/editor-store";
import { ColorField, SwitchField } from "../property-panel/fields";
import { useEndCoalescing } from "../property-panel/usePanelDispatch";

/*
  The section divider editor: the property panel for a divider (its image
  or the section around it). Every change re-draws the divider on the
  canvas at once from its SVG; the email's PNG is drawn from the same SVG
  on the server. "Use this style everywhere" keeps every divider in the
  email parallel, and "Save to Content Studio" keeps a copy of the PNG in
  the library.
*/

const SHAPE_OPTIONS: ReadonlyArray<{ value: DividerShape; label: string }> = [
  { value: "slant", label: "Slant" },
  { value: "curve", label: "Curve" },
  { value: "wave", label: "Wave" },
  { value: "zigzag", label: "Zigzag" },
  { value: "straight", label: "Straight" },
];

const SLANT_ANGLE_RANGE = { min: 0.5, max: 11 } as const;

function ShapeIcon({ shape, direction }: { shape: DividerShape; direction: DividerSpec["direction"] }) {
  const icon = buildDividerSvgDataUri({
    shape,
    direction,
    depth: DEFAULT_DIVIDER_DEPTH_BY_SHAPE[shape] * (shape === "zigzag" || shape === "wave" ? 3 : 2),
    count: shape === "zigzag" ? 4 : shape === "wave" ? 2 : 1,
    topColor: "#52525b",
    bottomColor: "#e4e4e7",
  });
  /*
    Decorative: the toggle item carries the label.
  */
  /* eslint-disable-next-line @next/next/no-img-element -- a data URI; nothing to optimize */
  return <img src={icon} alt="" aria-hidden className="h-4 w-7 rounded-[2px] object-fill" />;
}

function SliderRow({
  label,
  value,
  readout,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  readout: string;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  const endCoalescing = useEndCoalescing();
  return (
    <div className="space-y-1.5" data-slot="panel-field">
      <div className="flex h-5 items-center justify-between gap-2 text-xs">
        <p className="font-medium text-muted-foreground">{label}</p>
        <span className="tabular-nums text-foreground">{readout}</span>
      </div>
      <Slider
        value={value}
        min={min}
        max={max}
        step={step}
        aria-label={label}
        aria-valuetext={readout}
        onValueChange={(next) => onChange(next as number)}
        onValueCommitted={() => endCoalescing()}
      />
    </div>
  );
}

/*
  The photo behind a cut side, so the panel's preview shows what the canvas
  shows.
*/
function photoBackground(seam: DividerSeam, spec: DividerSpec): string | undefined {
  const url = (spec.cutsInto === "above" ? seam.above : seam.below)?.properties.backgroundImageUrl;
  return url === undefined ? undefined : `url(${JSON.stringify(url)})`;
}

function FieldLabel({ children }: { children: ReactNode }) {
  return <p className="text-xs font-medium text-muted-foreground">{children}</p>;
}

export function DividerPanel({ seam }: { seam: DividerSeam }) {
  const dispatch = useEditorStore((state) => state.dispatch);
  const doc = useEditorStore((state) => state.doc);
  const sessionId = useEditorStore((state) => state.authorId);
  const endCoalescing = useEndCoalescing();
  const [isSaving, setIsSaving] = useState(false);
  const spec = seam.image.properties.divider!;
  const otherDividerCount = countDividers(doc) - 1;
  const matched = matchDividerToSeam(doc, seam);
  const isMatched = matched.topColor === spec.topColor && matched.bottomColor === spec.bottomColor;
  const photoSide = getDividerPhotoSide(doc, seam);
  /*
    A cut whose photo has gone draws as a flat color again, so its color
    can be edited again too.
  */
  const isCuttingAbove = spec.cutsInto === "above" && photoSide === "above";
  const isCuttingBelow = spec.cutsInto === "below" && photoSide === "below";

  function write(next: DividerSpec) {
    for (const op of buildWriteDividerOps({ seam, spec: next })) {
      dispatch(op);
    }
  }

  function writeOnce(next: DividerSpec) {
    write(next);
    endCoalescing();
  }

  function changeShape(shape: DividerShape) {
    if (shape === spec.shape) {
      return;
    }
    writeOnce({
      ...spec,
      shape,
      depth: DEFAULT_DIVIDER_DEPTH_BY_SHAPE[shape],
      count: DEFAULT_DIVIDER_COUNT_BY_SHAPE[shape],
    });
  }

  async function saveToLibrary() {
    if (sessionId === null) {
      return;
    }
    setIsSaving(true);
    try {
      const response = await fetch("/api/dividers/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, spec }),
      });
      const payload = (await response.json().catch(() => null)) as { isOk: boolean; message?: string } | null;
      if (payload?.isOk === true) {
        toast.success("Divider saved to Content Studio");
      } else {
        toast.error("Couldn't save the divider", { description: payload?.message ?? "Please try again." });
      }
    } catch {
      toast.error("Couldn't save the divider", { description: "Please try again." });
    } finally {
      setIsSaving(false);
    }
  }

  const hasCount = spec.shape === "wave" || spec.shape === "zigzag";
  const hasDirection = spec.shape !== "straight";
  const lineWidth = spec.lineColor === undefined ? 0 : (spec.lineWidth ?? 0);

  return (
    <div className="space-y-4 p-4" data-testid="divider-panel">
      <div className="space-y-2">
        <PanelSectionHeading>Section divider</PanelSectionHeading>
        <div
          className="overflow-hidden rounded-md border bg-muted bg-cover bg-center"
          style={isCuttingAbove || isCuttingBelow ? { backgroundImage: photoBackground(seam, spec) } : undefined}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a data URI; nothing to optimize */}
          <img
            src={buildDividerSvgDataUri(spec)}
            alt={`Preview: ${describeDivider(spec)}`}
            className="block h-auto w-full"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <FieldLabel>Shape</FieldLabel>
        <ToggleGroup
          aria-label="Shape"
          variant="outline"
          spacing={0}
          className="w-full"
          value={[spec.shape]}
          onValueChange={(groupValue: string[]) => {
            const next = SHAPE_OPTIONS.find((option) => option.value === groupValue[0]);
            if (next !== undefined) {
              changeShape(next.value);
            }
          }}
        >
          {SHAPE_OPTIONS.map((option) => (
            <ToggleGroupItem
              key={option.value}
              value={option.value}
              aria-label={option.label}
              title={option.label}
              size="sm"
              className="flex-1"
            >
              <ShapeIcon shape={option.value} direction={spec.direction} />
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {hasDirection && (
        <Button
          variant="outline"
          size="sm"
          className="w-full gap-1.5"
          onClick={() => writeOnce({ ...spec, direction: spec.direction === "down" ? "up" : "down" })}
        >
          <FlipHorizontal2 className="size-4" aria-hidden />
          Flip direction
        </Button>
      )}

      {spec.shape === "slant" ? (
        <SliderRow
          label="Angle"
          value={getDividerAngleDegrees(spec.depth)}
          readout={`${getDividerAngleDegrees(spec.depth)}°`}
          min={SLANT_ANGLE_RANGE.min}
          max={SLANT_ANGLE_RANGE.max}
          step={0.1}
          onChange={(angle) => write({ ...spec, depth: getDividerDepthForAngle(angle) })}
        />
      ) : (
        <SliderRow
          label="Height"
          value={spec.depth}
          readout={`${spec.depth}px`}
          min={DIVIDER_DEPTH_RANGE.min}
          max={DIVIDER_DEPTH_RANGE.max}
          step={1}
          onChange={(depth) => write({ ...spec, depth })}
        />
      )}

      {hasCount && (
        <SliderRow
          label={spec.shape === "wave" ? "Waves" : "Teeth"}
          value={spec.count}
          readout={String(spec.count)}
          min={DIVIDER_COUNT_RANGE.min}
          max={DIVIDER_COUNT_RANGE.max}
          step={1}
          onChange={(count) => write({ ...spec, count })}
        />
      )}

      {spec.shape === "curve" && (
        <SliderRow
          label="Roundness"
          value={spec.roundness ?? 0}
          readout={`${spec.roundness ?? 0}%`}
          min={DIVIDER_ROUNDNESS_RANGE.min}
          max={DIVIDER_ROUNDNESS_RANGE.max}
          step={1}
          onChange={(roundness) => {
            const next: DividerSpec = { ...spec, roundness };
            if (roundness === 0) {
              delete next.roundness;
            }
            write(next);
          }}
        />
      )}

      {photoSide !== undefined && (
        <SwitchField
          label={`Cut into the photo ${photoSide}`}
          isChecked={spec.cutsInto === photoSide}
          helpText="The photo itself ends in this shape, instead of a flat color next to it."
          onCommit={(isChecked) => writeOnce(withCutsInto(spec, isChecked ? photoSide : undefined))}
        />
      )}

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <PanelSectionHeading>Colors</PanelSectionHeading>
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="xs"
              className="h-6 gap-1 px-1.5 text-xs"
              title="Swap the top and bottom colors"
              disabled={isCuttingAbove || isCuttingBelow}
              onClick={() => writeOnce({ ...spec, topColor: spec.bottomColor, bottomColor: spec.topColor })}
            >
              <ArrowDownUp className="size-3" aria-hidden />
              Swap
            </Button>
            <Button
              variant="ghost"
              size="xs"
              className="h-6 gap-1 px-1.5 text-xs"
              disabled={isMatched}
              title="Take the colors from the sections above and below"
              onClick={() => writeOnce(matched)}
            >
              <Pipette className="size-3" aria-hidden />
              Match sections
            </Button>
          </div>
        </div>
        {!isCuttingAbove && (
          <ColorField
            label="Top"
            value={spec.topColor}
            onCommit={(value) => {
              const color = normalizeHexColor(value);
              if (color !== null) {
                write({ ...spec, topColor: color });
              }
            }}
          />
        )}
        {!isCuttingBelow && (
          <ColorField
            label="Bottom"
            value={spec.bottomColor}
            onCommit={(value) => {
              const color = normalizeHexColor(value);
              if (color !== null) {
                write({ ...spec, bottomColor: color });
              }
            }}
          />
        )}
      </div>

      <div className="space-y-3">
        <PanelSectionHeading>Accent line</PanelSectionHeading>
        <SliderRow
          label="Line width"
          value={lineWidth}
          readout={lineWidth === 0 ? "None" : `${lineWidth}px`}
          min={DIVIDER_LINE_WIDTH_RANGE.min}
          max={DIVIDER_LINE_WIDTH_RANGE.max}
          step={1}
          onChange={(width) => {
            if (width === 0) {
              const withoutLine: DividerSpec = { ...spec };
              delete withoutLine.lineColor;
              delete withoutLine.lineWidth;
              write(withoutLine);
              return;
            }
            write({ ...spec, lineWidth: width, lineColor: spec.lineColor ?? "#ffffff" });
          }}
        />
        {lineWidth > 0 && (
          <ColorField
            label="Line color"
            value={spec.lineColor}
            onCommit={(value) => {
              const color = normalizeHexColor(value);
              if (color !== null) {
                write({ ...spec, lineColor: color });
              }
            }}
          />
        )}
      </div>

      <div className="space-y-2 border-t pt-4">
        {otherDividerCount > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="w-full gap-1.5"
            onClick={() => {
              for (const op of buildApplyStyleEverywhereOps({ doc, sourceImageId: seam.image.id, spec })) {
                dispatch(op);
              }
              endCoalescing();
              toast.success(
                otherDividerCount === 1 ? "The other divider now matches" : `All ${otherDividerCount} other dividers now match`,
              );
            }}
          >
            <Paintbrush className="size-4" aria-hidden />
            Use this style on every divider
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          className="w-full gap-1.5"
          disabled={isSaving || sessionId === null}
          onClick={() => void saveToLibrary()}
        >
          {isSaving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          Save to Content Studio
        </Button>
      </div>
    </div>
  );
}
