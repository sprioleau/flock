"use client";

import type { RefObject } from "react";
import { LAYER_SHAPES, MAX_ART_HEIGHT, MAX_ART_WIDTH, MAX_LAYER_TEXT_LENGTH, MIN_ART_SIDE, type LayerShadow, type LayerShape } from "@flock/email-sdk";
import { AlignField, ColorField, DropdownField, NumberField, SelectField, SwitchField, TextField } from "@/components/studio/property-panel/fields";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { getLayersFrame, scaleLayers, turnLayers } from "@/lib/graphics/layers/geometry";
import type { ArtLayer, ImageLayer, LayeredArt, LayerFont, ShapeLayer, TextLayer } from "@/lib/graphics/layers/recipe";
import { isOpenShape, LAYER_SHAPE_LABELS } from "@/lib/graphics/layers/shapes";
import { PICTURE_WEB_FONTS } from "@/lib/picture-import/reading";
import { replaceLayers, updateLayers } from "./layer-edits";

/*
  The numbers behind the handles, and everything a handle can't do. With
  nothing picked it shows the picture's own size and background.
*/

const SHADOW_OPTIONS: { value: LayerShadow; label: string }[] = [
  { value: "none", label: "None" },
  { value: "soft", label: "Soft" },
  { value: "lifted", label: "Lifted" },
];
const WEIGHT_OPTIONS = [
  { value: "400", label: "Regular" },
  { value: "500", label: "Medium" },
  { value: "600", label: "Semibold" },
  { value: "700", label: "Bold" },
  { value: "800", label: "Extra bold" },
  { value: "900", label: "Black" },
];
const SHAPE_OPTIONS = LAYER_SHAPES.map((value) => ({ value, label: LAYER_SHAPE_LABELS[value] }));
const CROP_OPTIONS = SHAPE_OPTIONS.filter(({ value }) => !isOpenShape(value));

export type ChangeArt = (update: (art: LayeredArt) => LayeredArt, key?: string) => void;

interface LayerFieldsProps {
  art: LayeredArt;
  selectedIds: readonly string[];
  brandFont: LayerFont;
  textRef: RefObject<HTMLTextAreaElement | null>;
  onChange: ChangeArt;
}

export function LayerFields({ art, selectedIds, brandFont, textRef, onChange }: LayerFieldsProps) {
  const selected = art.layers.filter((layer) => selectedIds.includes(layer.id));
  const only = selected.length === 1 ? selected[0]! : null;
  const frame = getLayersFrame(selected);
  const selectionKey = selectedIds.join();

  if (frame === null) {
    return (
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <NumberField label="Picture width" value={art.width} min={MIN_ART_SIDE} max={MAX_ART_WIDTH} step={1} unit="px" onCommit={(width) => (width === undefined ? undefined : onChange((current) => ({ ...current, width: Math.round(width) }), "art-width"))} />
          <NumberField label="Picture height" value={art.height} min={MIN_ART_SIDE} max={MAX_ART_HEIGHT} step={1} unit="px" onCommit={(height) => (height === undefined ? undefined : onChange((current) => ({ ...current, height: Math.round(height) }), "art-height"))} />
        </div>
        <ColorField
          label="Background"
          value={art.background === "transparent" ? undefined : art.background}
          isClearable
          transparentWhenUnset
          onCommit={(color) => {
            if (color === undefined || isHex(color)) {
              onChange((current) => ({ ...current, background: color ?? "transparent" }), "art-background");
            }
          }}
        />
      </div>
    );
  }

  function changeAll(patch: Partial<Pick<ArtLayer, "opacity" | "shadow" | "isFlipped">>, key?: string) {
    onChange((current) => updateLayers({ art: current, ids: selectedIds, update: (layer) => ({ ...layer, ...patch }) }), key === undefined ? undefined : `${key}-${selectionKey}`);
  }

  return (
    <div className="flex flex-col gap-3">
      {only?.type === "text" ? <TextFields key={only.id} layer={only} brandFont={brandFont} textRef={textRef} onChange={onChange} /> : null}
      {only?.type === "shape" || only?.type === "image" ? <OutlineFields key={only.id} layer={only} onChange={onChange} /> : null}
      <div className="grid grid-cols-2 gap-3">
        <NumberField
          label="Tilt"
          value={frame.rotation}
          min={-180}
          max={180}
          step={1}
          unit="°"
          onCommit={(rotation) => {
            if (rotation !== undefined) {
              onChange((current) => {
                const layers = current.layers.filter(({ id }) => selectedIds.includes(id));
                const now = getLayersFrame(layers)!;
                return replaceLayers({ art: current, layers: turnLayers({ layers, frame: now, degrees: rotation - now.rotation }) });
              }, `tilt-${selectionKey}`);
            }
          }}
        />
        <NumberField label="Opacity" value={Math.round(selected[0]!.opacity * 100)} min={0} max={100} step={5} unit="%" onCommit={(percent) => (percent === undefined ? undefined : changeAll({ opacity: percent / 100 }, "opacity"))} />
        {only === null ? null : (
          <>
            {(["width", "height"] as const).map((side) =>
              only.type === "text" && side === "height" ? null : (
                <NumberField
                  key={side}
                  label={side === "width" ? "Width" : "Height"}
                  value={Math.round(only[side] * 10) / 10}
                  min={1}
                  max={4800}
                  step={1}
                  unit="px"
                  onCommit={(value) => {
                    if (value !== undefined) {
                      onChange((current) => {
                        const layers = current.layers.filter(({ id }) => id === only.id);
                        const by = value / layers[0]![side];
                        return replaceLayers({ art: current, layers: scaleLayers({ layers, frame: getLayersFrame(layers)!, scaleX: side === "width" ? by : 1, scaleY: side === "height" ? by : 1, anchor: { x: 0, y: 0 } }) });
                      }, `${side}-${only.id}`);
                    }
                  }}
                />
              ),
            )}
          </>
        )}
      </div>
      <SelectField label="Shadow" value={selected[0]!.shadow} options={SHADOW_OPTIONS} onCommit={(shadow) => (shadow === undefined ? undefined : changeAll({ shadow }))} />
      {only === null || only.type === "text" ? null : <SwitchField label="Mirror" isChecked={only.isFlipped} onCommit={(isFlipped) => changeAll({ isFlipped })} />}
    </div>
  );
}

function isHex(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value);
}

function TextFields({ layer, brandFont, textRef, onChange }: { layer: TextLayer; brandFont: LayerFont; textRef: RefObject<HTMLTextAreaElement | null>; onChange: ChangeArt }) {
  function change(patch: Partial<TextLayer>, key: string) {
    onChange((art) => updateLayers({ art, ids: [layer.id], update: (current) => (current.type === "text" ? { ...current, ...patch } : current) }), `${key}-${layer.id}`);
  }
  const families = [...new Set([brandFont.family, layer.font.family, ...PICTURE_WEB_FONTS])];
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="layer-words" className="text-xs text-muted-foreground">
          Words
        </Label>
        <Textarea id="layer-words" ref={textRef} rows={2} value={layer.text} maxLength={MAX_LAYER_TEXT_LENGTH} onChange={(event) => change({ text: event.target.value }, "text")} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <DropdownField
          label="Font"
          value={layer.font.family}
          options={families.map((family) => ({ value: family, label: family === brandFont.family ? `${family} (brand)` : family }))}
          onCommit={(family) => change({ font: family === brandFont.family ? brandFont : { family } }, "font")}
        />
        <DropdownField label="Weight" value={String(layer.weight)} options={WEIGHT_OPTIONS} onCommit={(weight) => change({ weight: Number(weight) }, "weight")} />
        <NumberField label="Text size" value={layer.size} min={6} max={400} step={1} unit="px" onCommit={(size) => (size === undefined ? undefined : change({ size }, "size"))} />
        <NumberField label="Letter spacing" value={layer.letterSpacing} min={-20} max={60} step={0.5} unit="px" onCommit={(letterSpacing) => (letterSpacing === undefined ? undefined : change({ letterSpacing }, "spacing"))} />
        <NumberField label="Line height" value={layer.lineHeight} min={0.7} max={3} step={0.05} onCommit={(lineHeight) => (lineHeight === undefined ? undefined : change({ lineHeight }, "leading"))} />
        <AlignField label="Align" value={layer.align} onCommit={(align) => (align === undefined ? undefined : change({ align }, "align"))} />
      </div>
      <ColorField label="Text color" value={layer.fill} onCommit={(fill) => (fill !== undefined && isHex(fill) ? change({ fill }, "fill") : undefined)} />
    </>
  );
}

function OutlineFields({ layer, onChange }: { layer: ShapeLayer | ImageLayer; onChange: ChangeArt }) {
  function change(patch: Partial<Pick<ShapeLayer, "shape" | "fill" | "stroke" | "strokeWidth" | "isDashed" | "radius">>, key: string) {
    onChange((art) => updateLayers({ art, ids: [layer.id], update: (current) => (current.type === "text" ? current : ({ ...current, ...patch } as ArtLayer)) }), `${key}-${layer.id}`);
  }
  const isOpen = isOpenShape(layer.shape);
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <DropdownField label={layer.type === "image" ? "Cut to" : "Shape"} value={layer.shape} options={layer.type === "image" ? CROP_OPTIONS : SHAPE_OPTIONS} onCommit={(shape) => change({ shape: shape as LayerShape }, "shape")} />
        {layer.shape === "box" ? <NumberField label="Corners" value={layer.radius} min={0} max={600} step={1} unit="px" onCommit={(radius) => (radius === undefined ? undefined : change({ radius }, "radius"))} /> : null}
      </div>
      {layer.type === "shape" ? (
        <ColorField
          label={isOpen ? "Color" : "Fill"}
          value={layer.fill === "none" ? undefined : layer.fill}
          isClearable={!isOpen}
          transparentWhenUnset={!isOpen}
          onCommit={(fill) => (fill === undefined ? change({ fill: "none" }, "fill") : isHex(fill) ? change({ fill }, "fill") : undefined)}
        />
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <NumberField label={isOpen ? "Thickness" : "Outline"} value={layer.strokeWidth} min={isOpen ? 1 : 0} max={40} step={1} unit="px" onCommit={(strokeWidth) => (strokeWidth === undefined ? undefined : change({ strokeWidth }, "stroke-width"))} />
        {isOpen || layer.strokeWidth === 0 ? null : <ColorField label="Outline color" value={layer.stroke} onCommit={(stroke) => (stroke !== undefined && isHex(stroke) ? change({ stroke }, "stroke") : undefined)} />}
      </div>
      {isOpen || layer.strokeWidth > 0 ? <SwitchField label="Dashed" isChecked={layer.isDashed} onCommit={(isDashed) => change({ isDashed }, "dash")} /> : null}
    </>
  );
}

export function AltTextField({ value, words, onChange }: { value: string | undefined; words: string; onChange: (alt: string | undefined) => void }) {
  return <TextField label="Alt text" value={value} emptyBehavior="clear" placeholder={words === "" ? "Say what the picture shows" : words} onCommit={onChange} />;
}
