"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useId } from "react";
import { AlignCenter, AlignLeft, AlignRight, RotateCcw, X } from "lucide-react";
import type { ImageShape, TextAlign } from "@flock/email-sdk";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { clampNumber as clampNumberValue, NumberInput } from "@/components/ui/number-input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ColorPickerPopover } from "./ColorPickerPopover";
import { useEndCoalescing } from "./usePanelDispatch";
import { useLiveDraft } from "./useLiveDraft";

/*
  Shared property-panel field controls. Every input event commits an op
  immediately (the canvas tracks in real time); the editor store's undo-stack
  coalescing merges rapid same-field dispatches into one undo entry per
  gesture. Blur ends the coalescing run.

  `helpText` is the SDK schema's `.describe()` string, surfaced as a hover
  tooltip on the field label.
*/

interface FieldShellProps {
  /*
    Omit for controls that are not labelable elements (e.g. toggle groups).
  */
  inputId?: string;
  label: string;
  helpText?: string;
  children: React.ReactNode;
}

function FieldShell({ inputId, label, helpText, children }: FieldShellProps) {
  return (
    <div className="space-y-1.5" data-slot="panel-field">
      {inputId !== undefined ? (
        <Label htmlFor={inputId} title={helpText} className="text-xs text-muted-foreground">
          {label}
        </Label>
      ) : (
        <p title={helpText} className="text-xs font-medium text-muted-foreground">
          {label}
        </p>
      )}
      {children}
    </div>
  );
}

/*
  ---------------------------------------------------------------------------
  Text
  ---------------------------------------------------------------------------
*/

export interface TextFieldProps {
  label: string;
  value: string | undefined;
  /*
    Committed when the input is emptied. "skip" keeps the last valid value.
  */
  emptyBehavior?: "skip" | "clear" | "commit";
  placeholder?: string;
  helpText?: string;
  onCommit: (value: string | undefined) => void;
}

export function TextField({
  label,
  value,
  emptyBehavior = "skip",
  placeholder,
  helpText,
  onCommit,
}: TextFieldProps) {
  const inputId = useId();
  const endCoalescing = useEndCoalescing();
  const { draft, setDraft, handleFocus, handleBlur } = useLiveDraft<string>({
    value: value ?? "",
    onCommit: (next) => {
      if (next.trim() === "") {
        if (emptyBehavior === "clear") {
          onCommit(undefined);
        } else if (emptyBehavior === "commit") {
          onCommit("");
        }
        return;
      }
      onCommit(next);
    },
    onGestureEnd: endCoalescing,
  });

  return (
    <FieldShell inputId={inputId} label={label} helpText={helpText}>
      <Input
        id={inputId}
        value={draft}
        placeholder={placeholder}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={handleFocus}
        onBlur={handleBlur}
      />
    </FieldShell>
  );
}

/*
  ---------------------------------------------------------------------------
  Number
  ---------------------------------------------------------------------------
*/

export interface NumberFieldProps {
  label: string;
  value: number | undefined;
  /*
    When true, an emptied input commits `undefined` (clears the override).
  */
  isClearable?: boolean;
  min?: number;
  max?: number;
  step?: number;
  /*
    Suffix shown inside the field (e.g. "px") when the label carries no unit.
  */
  unit?: string;
  placeholder?: string;
  /*
    Where an empty field starts stepping from. Defaults to the placeholder
    when it is a number (the inherited value the field shows).
  */
  fallbackValue?: number;
  helpText?: string;
  onCommit: (value: number | undefined) => void;
}

function clampNumber({ value, min, max }: { value: number; min?: number; max?: number }): number {
  return clampNumberValue(value, { min, max });
}

/*
  The numeric field every design property uses: the shared NumberInput
  (steppers, arrow keys, clamping) inside the panel's label shell. Typing
  commits live, like every other panel field; blur ends the gesture.
*/
export function NumberField({
  label,
  value,
  isClearable = false,
  min,
  max,
  step,
  unit,
  placeholder,
  fallbackValue,
  helpText,
  onCommit,
}: NumberFieldProps) {
  const inputId = useId();
  const endCoalescing = useEndCoalescing();
  const placeholderNumber =
    placeholder !== undefined && placeholder.trim() !== "" && Number.isFinite(Number(placeholder))
      ? Number(placeholder)
      : undefined;

  return (
    <FieldShell inputId={inputId} label={label} helpText={helpText}>
      <NumberInput
        id={inputId}
        value={value}
        isClearable={isClearable}
        min={min}
        max={max}
        step={step}
        unit={unit}
        placeholder={placeholder}
        fallbackValue={fallbackValue ?? placeholderNumber}
        stepperLabel={label.toLowerCase()}
        onValueChange={onCommit}
        onGestureEnd={endCoalescing}
      />
    </FieldShell>
  );
}

/*
  ---------------------------------------------------------------------------
  Percent slider
  ---------------------------------------------------------------------------
*/

export interface PercentSliderFieldProps {
  label: string;
  /*
    Current percent, or undefined when the property is cleared (e.g. "natural").
  */
  valuePercent: number | undefined;
  min: number;
  max: number;
  step: number;
  /*
    Exact-value readout beside the percent (e.g. "510px").
  */
  detailText?: string;
  /*
    Readout shown when valuePercent is undefined (e.g. "natural").
  */
  clearedLabel?: string;
  /*
    Where the thumb rests while cleared. Defaults to max (e.g. a cleared
    width is the natural, full width).
  */
  clearedSliderPercent?: number;
  /*
    Renders a clear affordance restoring the undefined state.
  */
  onClear?: () => void;
  helpText?: string;
  onCommit: (percent: number) => void;
}

/*
  A percentage slider following the panel's instant-apply law: EVERY slider
  movement commits an op immediately (`onValueChange` — the canvas tracks the
  drag in real time, never debounced); releasing the thumb ends the store's
  coalescing gesture (`onValueCommitted`), so one drag = one undo step. The
  readout keeps the exact number visible next to the human-facing percent.
*/
export function PercentSliderField({
  label,
  valuePercent,
  min,
  max,
  step,
  detailText,
  clearedLabel = "unset",
  clearedSliderPercent,
  onClear,
  helpText,
  onCommit,
}: PercentSliderFieldProps) {
  const endCoalescing = useEndCoalescing();
  const sliderPercent = clampNumber({ value: valuePercent ?? clearedSliderPercent ?? max, min, max });

  const isCleared = valuePercent === undefined;

  /*
    Label row on top (with the reset beside it), a full-width slider, then
    the readout BELOW it: the percent leads, the exact pixels trail on the
    right, so the slider gets the panel's whole width.
  */
  return (
    <div className="space-y-1.5" data-slot="panel-field">
      <div className="flex h-5 items-center justify-between gap-2">
        <p title={helpText} className="text-xs font-medium text-muted-foreground">
          {label}
        </p>
        {onClear !== undefined && !isCleared && (
          <Button
            variant="ghost"
            size="xs"
            className="h-5 gap-1 px-1.5 text-xs text-muted-foreground hover:text-foreground"
            aria-label={`Reset ${label.toLowerCase()}`}
            title={`Reset to ${clearedLabel}`}
            onClick={() => {
              onClear();
              endCoalescing();
            }}
          >
            <RotateCcw className="size-3" aria-hidden />
            Reset
          </Button>
        )}
      </div>
      <Slider
        value={sliderPercent}
        min={min}
        max={max}
        step={step}
        aria-label={label}
        aria-valuetext={isCleared ? clearedLabel : detailText === undefined ? `${valuePercent}%` : `${valuePercent}%, ${detailText}`}
        onValueChange={(next) => onCommit(next as number)}
        onValueCommitted={() => endCoalescing()}
      />
      <div
        className="flex items-baseline justify-between text-xs tabular-nums"
        data-slot="slider-readout"
      >
        <span className="font-medium text-foreground">{isCleared ? clearedLabel : `${valuePercent}%`}</span>
        {!isCleared && detailText !== undefined && <span className="text-muted-foreground">{detailText}</span>}
      </div>
    </div>
  );
}

/*
  ---------------------------------------------------------------------------
  Color
  ---------------------------------------------------------------------------
*/

/*
  Normalize a CSS hex color to #rrggbb for the native color input; null if not hex.
*/
function toSwatchHex(color: string): string | null {
  const match = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(color.trim());
  if (match === null) {
    return null;
  }
  const hex = color.trim().slice(1);
  if (hex.length === 6) {
    return `#${hex.toLowerCase()}`;
  }
  const [r, g, b] = hex.toLowerCase();
  return `#${r}${r}${g}${g}${b}${b}`;
}

export interface ColorFieldProps {
  label: string;
  value: string | undefined;
  /*
    Resolved fallback shown (and used for the swatch) when no override is set.
  */
  fallbackColor?: string;
  /*
    When true, the override can be cleared (empty text or the clear button).
  */
  isClearable?: boolean;
  helpText?: string;
  onCommit: (value: string | undefined) => void;
}

export function ColorField({
  label,
  value,
  fallbackColor,
  isClearable = false,
  helpText,
  onCommit,
}: ColorFieldProps) {
  const inputId = useId();
  const endCoalescing = useEndCoalescing();
  const { draft, setDraft, handleFocus, handleBlur } = useLiveDraft<string>({
    value: value ?? "",
    onCommit: (next) => {
      const trimmed = next.trim();
      if (trimmed === "") {
        if (isClearable) {
          onCommit(undefined);
        }
        return;
      }
      onCommit(trimmed);
    },
    onGestureEnd: endCoalescing,
  });

  const effectiveColor = draft.trim() === "" ? (fallbackColor ?? "") : draft;
  const swatchHex = toSwatchHex(effectiveColor) ?? "#000000";
  const hasOverride = value !== undefined;

  return (
    <FieldShell inputId={inputId} label={label} helpText={helpText}>
      <div className="flex items-center gap-1.5">
        {/*
          Item 24: the swatch opens the app's color-picker popover
          (saturation/hue, eyedropper, hex/RGB, brand palette) instead of
          the native input. Picks live-commit through the same draft.
        */}
        <ColorPickerPopover
          color={swatchHex}
          ariaLabel={`${label} color swatch`}
          onPick={setDraft}
          onGestureEnd={endCoalescing}
        />
        <Input
          id={inputId}
          value={draft}
          placeholder={fallbackColor}
          spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
          onFocus={handleFocus}
          onBlur={handleBlur}
          className="font-mono"
        />
        {isClearable && hasOverride ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Clear ${label} override`}
            onClick={() => onCommit(undefined)}
          >
            <X />
          </Button>
        ) : null}
      </div>
    </FieldShell>
  );
}

/*
  ---------------------------------------------------------------------------
  Alignment
  ---------------------------------------------------------------------------
*/

const ALIGN_OPTIONS: ReadonlyArray<{ align: TextAlign; icon: React.ReactNode }> = [
  { align: "left", icon: <AlignLeft /> },
  { align: "center", icon: <AlignCenter /> },
  { align: "right", icon: <AlignRight /> },
];

export interface AlignFieldProps {
  label: string;
  value: TextAlign | undefined;
  /*
    When true, unpressing the active option commits `undefined` (clears).
  */
  isClearable?: boolean;
  helpText?: string;
  onCommit: (value: TextAlign | undefined) => void;
}

export function AlignField({
  label,
  value,
  isClearable = false,
  helpText,
  onCommit,
}: AlignFieldProps) {
  return (
    <FieldShell label={label} helpText={helpText}>
      <ToggleGroup
        aria-label={label}
        variant="outline"
        spacing={0}
        value={value === undefined ? [] : [value]}
        onValueChange={(groupValue: string[]) => {
          const next = groupValue[0];
          if (next === "left" || next === "center" || next === "right") {
            onCommit(next);
          } else if (isClearable) {
            onCommit(undefined);
          }
        }}
      >
        {ALIGN_OPTIONS.map(({ align, icon }) => (
          <ToggleGroupItem key={align} value={align} aria-label={`Align ${align}`} size="sm">
            {icon}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </FieldShell>
  );
}

/*
  ---------------------------------------------------------------------------
  Image shape (one-click cuts for an image)
  ---------------------------------------------------------------------------
*/

/*
  "rectangle" is the absence of a shape: the image keeps its corner radius.
  Each icon draws the cut itself, so the row reads at a glance.
*/
type ImageShapeChoice = ImageShape | "rectangle";

const SHAPE_ICON_PATHS: Record<ImageShapeChoice, React.ReactNode> = {
  rectangle: <rect x="3" y="4" width="14" height="12" rx="1.5" />,
  circle: <circle cx="10" cy="10" r="6.5" />,
  pill: <rect x="2.5" y="6" width="15" height="8" rx="4" />,
  "arch-top": <path d="M3.5 17V10a6.5 6.5 0 0 1 13 0v7z" />,
  "arch-bottom": <path d="M3.5 3v7a6.5 6.5 0 0 0 13 0V3z" />,
};

const IMAGE_SHAPE_OPTIONS: ReadonlyArray<{ value: ImageShapeChoice; label: string }> = [
  { value: "rectangle", label: "Rectangle" },
  { value: "circle", label: "Circle" },
  { value: "pill", label: "Pill" },
  { value: "arch-top", label: "Arch on top" },
  { value: "arch-bottom", label: "Arch on bottom" },
];

export interface ImageShapeFieldProps {
  label: string;
  value: ImageShape | undefined;
  helpText?: string;
  onCommit: (value: ImageShape | undefined) => void;
}

export function ImageShapeField({ label, value, helpText, onCommit }: ImageShapeFieldProps) {
  const current: ImageShapeChoice = value ?? "rectangle";
  return (
    <FieldShell label={label} helpText={helpText}>
      <ToggleGroup
        aria-label={label}
        variant="outline"
        spacing={0}
        value={[current]}
        onValueChange={(groupValue: string[]) => {
          const next = IMAGE_SHAPE_OPTIONS.find((option) => option.value === groupValue[0]);
          /*
            Pressing the active option again leaves it pressed: a shape is
            always chosen, and "Rectangle" is the way back.
          */
          if (next === undefined) {
            return;
          }
          onCommit(next.value === "rectangle" ? undefined : next.value);
        }}
      >
        {IMAGE_SHAPE_OPTIONS.map((option) => (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            aria-label={option.label}
            title={option.label}
            size="sm"
          >
            <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="size-4">
              {SHAPE_ICON_PATHS[option.value]}
            </svg>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </FieldShell>
  );
}

/*
  ---------------------------------------------------------------------------
  Select (small fixed set of labelled options, rendered as a toggle group)
  ---------------------------------------------------------------------------
*/

export interface SelectFieldOption<T extends string> {
  value: T;
  label: string;
}

export interface SelectFieldProps<T extends string> {
  label: string;
  value: T | undefined;
  options: ReadonlyArray<SelectFieldOption<T>>;
  /*
    When true, unpressing the active option commits `undefined` (clears).
  */
  isClearable?: boolean;
  helpText?: string;
  onCommit: (value: T | undefined) => void;
}

export interface DropdownFieldOption {
  value: string;
  label: string;
}

export interface DropdownFieldProps {
  label: string;
  value: string | undefined;
  options: ReadonlyArray<DropdownFieldOption>;
  /*
    True when each option's value is a CSS font stack: the option then
    previews itself in that font. Off for every other list: a value like
    "solid" set as font-family names no installed font, so the browser fell
    back to its default serif (the "serif border styles" bug).
  */
  isFontPreview?: boolean;
  helpText?: string;
  onCommit: (value: string) => void;
}

/*
  An option's own style: font lists preview each stack in its font; every
  other list keeps the UI font (see DropdownFieldProps.isFontPreview).
*/
export function getDropdownOptionStyle(
  option: DropdownFieldOption,
  isFontPreview: boolean,
): React.CSSProperties | undefined {
  return isFontPreview ? { fontFamily: option.value } : undefined;
}

/*
  A themed single-select dropdown the height of the Input control — for option
  sets too large for SelectField's segmented toggle (e.g. email-safe font
  stacks). A current value that matches no option renders as a disabled
  "Custom" entry so the control always reflects the underlying doc.
*/
export function DropdownField({ label, value, options, isFontPreview = false, helpText, onCommit }: DropdownFieldProps) {
  const inputId = useId();
  const isKnownValue = value === undefined || options.some((option) => option.value === value);

  return (
    <FieldShell inputId={inputId} label={label} helpText={helpText}>
      <Select
        value={value ?? ""}
        onValueChange={(next) => {
          if (typeof next === "string") {
            onCommit(next);
          }
        }}
      >
        <SelectTrigger id={inputId} className="w-full min-w-0">
          <SelectValue>
            {(current: string) => options.find((option) => option.value === current)?.label ?? "Custom"}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {!isKnownValue && (
            <SelectItem value={value ?? ""} disabled>
              Custom
            </SelectItem>
          )}
          {options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value}
              style={getDropdownOptionStyle(option, isFontPreview)}
            >
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FieldShell>
  );
}

export function SelectField<T extends string>({
  label,
  value,
  options,
  isClearable = false,
  helpText,
  onCommit,
}: SelectFieldProps<T>) {
  return (
    <FieldShell label={label} helpText={helpText}>
      <ToggleGroup
        aria-label={label}
        variant="outline"
        spacing={0}
        value={value === undefined ? [] : [value]}
        onValueChange={(groupValue: string[]) => {
          const next = options.find((option) => option.value === groupValue[0]);
          if (next !== undefined) {
            onCommit(next.value);
          } else if (isClearable) {
            onCommit(undefined);
          }
        }}
      >
        {options.map((option) => (
          <ToggleGroupItem key={option.value} value={option.value} size="sm" className="text-xs">
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </FieldShell>
  );
}
