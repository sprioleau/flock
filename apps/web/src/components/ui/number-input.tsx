"use client";

import * as React from "react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";

import { cn } from "@/lib/utils";

/*
  NumberInput: the one numeric control for values that change the email
  design (padding, radius, border width, letter spacing, line height, font
  size, widths...). It follows the shadcn number-input pattern: a text input
  with a stacked pair of chevron steppers on its right edge, plus an optional
  unit suffix.

  Behavior:
  - Steppers and ArrowUp/ArrowDown move by `step`; Shift moves by
    `largeStep` (10 steps by default). Results are clamped to min/max and
    rounded to the step's precision (0.1 + 0.2 never shows 0.30000000000000004).
  - Stepping from an empty field starts at `fallbackValue` (the effective
    value the placeholder shows), so "24" placeholder + Up gives 25.
  - An empty field is a real state when `isClearable`: it commits
    `undefined` (the "Auto"/inherit value) and shows the placeholder.
  - Typing: in "live" mode (the panel default) every valid keystroke commits,
    clamped, so the canvas tracks in real time; the editor store's gesture
    coalescing keeps that to one undo step. In "settled" mode typing only
    edits the draft and the value commits on blur or Enter. Steppers and
    arrow keys always commit at once.
  - Blur and Enter end the gesture (`onGestureEnd`) and snap the text back to
    the committed value, dropping any invalid or out-of-range text.

  The native number type is NOT used: its spinners are tiny, unstyleable and
  change the value on mouse wheel. The input is a text field with
  role="spinbutton" and inputMode="decimal".
*/

/*
  ---------------------------------------------------------------------------
  Pure helpers (exported for tests)
  ---------------------------------------------------------------------------
*/

export function clampNumber(value: number, { min, max }: { min?: number; max?: number }): number {
  let result = value;
  if (min !== undefined && result < min) {
    result = min;
  }
  if (max !== undefined && result > max) {
    result = max;
  }
  return result;
}

function decimalPlaces(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const text = String(value);
  const exponent = /e-(\d+)$/.exec(text);
  if (exponent !== null) {
    return Number(exponent[1]);
  }
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : text.length - dot - 1;
}

/*
  Round to the precision of the step (and of the starting value), which is
  what keeps repeated 0.05 steps on a line height from drifting.
*/
export function roundToPrecision(value: number, places: number): number {
  return Number(value.toFixed(Math.min(places, 10)));
}

/*
  Parse the draft text. Returns null for empty text, NaN for text that is
  not (yet) a number ("-", ".", "1e"), else the number.
*/
export function parseNumberDraft(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") {
    return null;
  }
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(trimmed)) {
    return Number.NaN;
  }
  return Number(trimmed);
}

export interface StepNumberInput {
  /*
    The number the step starts from, or undefined for an empty field.
  */
  current: number | undefined;
  direction: 1 | -1;
  step: number;
  /*
    Multiplier for Shift (largeStep / step); 1 for a plain step.
  */
  multiplier?: number;
  min?: number;
  max?: number;
  /*
    Where an empty field starts (the effective value it inherits).
  */
  fallbackValue?: number;
}

export function stepNumber({
  current,
  direction,
  step,
  multiplier = 1,
  min,
  max,
  fallbackValue,
}: StepNumberInput): number {
  const base = current ?? fallbackValue;
  if (base === undefined) {
    /*
      Nothing to step from: land on the bottom of the range (or 0).
    */
    return clampNumber(min !== undefined && min > 0 ? min : 0, { min, max });
  }
  const places = Math.max(decimalPlaces(step), decimalPlaces(base));
  const next = roundToPrecision(base + direction * step * multiplier, places);
  return clampNumber(next, { min, max });
}

/*
  What committing this draft text means: a number (clamped), undefined (the
  field was emptied and may be), or "invalid" (leave the value alone).
*/
export function resolveNumberDraft({
  text,
  isClearable,
  min,
  max,
}: {
  text: string;
  isClearable: boolean;
  min?: number;
  max?: number;
}): number | undefined | "invalid" {
  const parsed = parseNumberDraft(text);
  if (parsed === null) {
    return isClearable ? undefined : "invalid";
  }
  if (Number.isNaN(parsed)) {
    return "invalid";
  }
  return clampNumber(parsed, { min, max });
}

export function formatNumber(value: number | undefined): string {
  return value === undefined ? "" : String(value);
}

export interface NumberInputConfig {
  min?: number;
  max?: number;
  step: number;
  largeStep?: number;
  isClearable: boolean;
  fallbackValue?: number;
  commitMode: "live" | "settled";
}

export type NumberInputEvent =
  | { type: "change"; text: string }
  | { type: "key"; key: string; shiftKey: boolean }
  | { type: "stepper"; direction: 1 | -1; shiftKey: boolean }
  | { type: "blur" };

export interface NumberInputTransition {
  /*
    The text the field shows next.
  */
  draft: string;
  /*
    Present when the event commits a new value (undefined = cleared).
  */
  commit?: { value: number | undefined };
  /*
    True at a gesture boundary (blur, Enter).
  */
  isGestureEnd: boolean;
  /*
    True when the event was consumed (keys: preventDefault).
  */
  isHandled: boolean;
}

/*
  Everything the field does, as one pure function of (draft, committed
  value, event): the component is a thin shell over it, and the tests drive
  it directly.
*/
export function transitionNumberInput({
  state,
  event,
  config,
}: {
  state: { draft: string; value: number | undefined };
  event: NumberInputEvent;
  config: NumberInputConfig;
}): NumberInputTransition {
  const { min, max, step, largeStep, isClearable, fallbackValue, commitMode } = config;
  const withCommit = (next: number | undefined) => (next === state.value ? {} : { commit: { value: next } });

  const settle = (): { shown: number | undefined; commit?: { value: number | undefined } } => {
    const resolved = resolveNumberDraft({ text: state.draft, isClearable, min, max });
    if (resolved === "invalid") {
      return { shown: state.value };
    }
    return { shown: resolved, ...withCommit(resolved) };
  };

  const stepBy = (direction: 1 | -1, isLarge: boolean): NumberInputTransition => {
    const parsed = parseNumberDraft(state.draft);
    const current = parsed === null || Number.isNaN(parsed) ? state.value : parsed;
    const multiplier = isLarge ? (largeStep ?? step * 10) / step : 1;
    const next = stepNumber({ current, direction, step, multiplier, min, max, fallbackValue });
    return { draft: formatNumber(next), ...withCommit(next), isGestureEnd: false, isHandled: true };
  };

  switch (event.type) {
    case "change": {
      if (commitMode === "settled") {
        return { draft: event.text, isGestureEnd: false, isHandled: true };
      }
      const resolved = resolveNumberDraft({ text: event.text, isClearable, min, max });
      return {
        draft: event.text,
        ...(resolved === "invalid" ? {} : withCommit(resolved)),
        isGestureEnd: false,
        isHandled: true,
      };
    }
    case "stepper":
      return stepBy(event.direction, event.shiftKey);
    case "key": {
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        return stepBy(event.key === "ArrowUp" ? 1 : -1, event.shiftKey);
      }
      if (event.key === "Enter") {
        const settled = settle();
        return {
          draft: formatNumber(settled.shown),
          ...(settled.commit === undefined ? {} : { commit: settled.commit }),
          isGestureEnd: true,
          isHandled: true,
        };
      }
      return { draft: state.draft, isGestureEnd: false, isHandled: false };
    }
    case "blur": {
      if (commitMode === "settled") {
        const settled = settle();
        return {
          draft: formatNumber(settled.shown),
          ...(settled.commit === undefined ? {} : { commit: settled.commit }),
          isGestureEnd: true,
          isHandled: true,
        };
      }
      /*
        Live mode already committed every valid keystroke: snap the text
        back to the committed value (drops invalid or out-of-range text).
      */
      return { draft: formatNumber(state.value), isGestureEnd: true, isHandled: true };
    }
  }
}

/*
  ---------------------------------------------------------------------------
  Component
  ---------------------------------------------------------------------------
*/

export interface NumberInputProps
  extends Omit<
    React.ComponentProps<"input">,
    "value" | "defaultValue" | "onChange" | "type" | "min" | "max" | "step" | "size"
  > {
  value: number | undefined;
  /*
    Called with each committed value (undefined = cleared).
  */
  onValueChange: (value: number | undefined) => void;
  /*
    The gesture boundary: blur and Enter (e.g. the store's endCoalescing).
  */
  onGestureEnd?: () => void;
  min?: number;
  max?: number;
  step?: number;
  /*
    Shift + arrow / Shift + stepper. Defaults to 10 steps.
  */
  largeStep?: number;
  /*
    When true, an emptied field commits undefined.
  */
  isClearable?: boolean;
  /*
    The value an empty field starts stepping from (its inherited value).
  */
  fallbackValue?: number;
  /*
    Suffix shown inside the field, e.g. "px".
  */
  unit?: string;
  commitMode?: "live" | "settled";
  size?: "default" | "sm";
  /*
    Names the steppers: "Increase {label}" / "Decrease {label}".
  */
  stepperLabel?: string;
}

function NumberInput({
  value,
  onValueChange,
  onGestureEnd,
  min,
  max,
  step = 1,
  largeStep,
  isClearable = false,
  fallbackValue,
  unit,
  commitMode = "live",
  size = "default",
  stepperLabel,
  className,
  disabled,
  onFocus,
  onBlur,
  onKeyDown,
  placeholder,
  ref,
  ...props
}: NumberInputProps) {
  const [draft, setDraft] = React.useState(() => formatNumber(value));
  const isEditingRef = React.useRef(false);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const valueRef = React.useRef(value);
  React.useEffect(() => {
    valueRef.current = value;
  });

  /*
    Follow the committed value while the field is idle (undo, other
    controls, agent edits). While focused the draft is the user's.
  */
  React.useEffect(() => {
    if (!isEditingRef.current) {
      setDraft(formatNumber(value));
    }
  }, [value]);

  const setInputRef = React.useCallback(
    (node: HTMLInputElement | null) => {
      inputRef.current = node;
      if (typeof ref === "function") {
        ref(node);
      } else if (ref !== null && ref !== undefined) {
        ref.current = node;
      }
    },
    [ref],
  );

  const config: NumberInputConfig = { min, max, step, largeStep, isClearable, fallbackValue, commitMode };

  /*
    Run one event through transitionNumberInput and apply its result.
  */
  const run = (event: NumberInputEvent): NumberInputTransition => {
    const result = transitionNumberInput({ state: { draft, value: valueRef.current }, event, config });
    setDraft(result.draft);
    if (result.commit !== undefined) {
      valueRef.current = result.commit.value;
      onValueChange(result.commit.value);
    }
    if (result.isGestureEnd) {
      onGestureEnd?.();
    }
    return result;
  };

  const isAtMax = max !== undefined && value !== undefined && value >= max;
  const isAtMin = min !== undefined && value !== undefined && value <= min;

  return (
    <div
      data-slot="number-input"
      data-size={size}
      data-disabled={disabled === true ? "" : undefined}
      className={cn(
        "group/number-input relative flex w-full min-w-0 items-stretch rounded-lg border border-input bg-transparent transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 has-aria-invalid:border-destructive has-aria-invalid:ring-3 has-aria-invalid:ring-destructive/20 data-disabled:cursor-not-allowed data-disabled:opacity-50 dark:bg-input/30",
        size === "sm" ? "h-8" : "h-9",
        className,
      )}
    >
      <input
        ref={setInputRef}
        type="text"
        inputMode="decimal"
        role="spinbutton"
        autoComplete="off"
        spellCheck={false}
        aria-valuenow={value}
        aria-valuemin={min}
        aria-valuemax={max}
        data-slot="number-input-field"
        value={draft}
        placeholder={placeholder}
        disabled={disabled}
        className={cn(
          "w-full min-w-0 flex-1 bg-transparent pl-2.5 tabular-nums outline-none placeholder:text-muted-foreground disabled:pointer-events-none",
          size === "sm" ? "text-xs" : "text-base md:text-sm",
          unit === undefined ? "pr-1" : "pr-0.5",
        )}
        onFocus={(event) => {
          isEditingRef.current = true;
          onFocus?.(event);
        }}
        onBlur={(event) => {
          isEditingRef.current = false;
          run({ type: "blur" });
          onBlur?.(event);
        }}
        onChange={(event) => {
          run({ type: "change", text: event.target.value });
        }}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.defaultPrevented || disabled === true) {
            return;
          }
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown" && event.key !== "Enter") {
            return;
          }
          event.preventDefault();
          run({ type: "key", key: event.key, shiftKey: event.shiftKey });
        }}
        {...props}
      />
      {unit !== undefined && (
        <span
          aria-hidden="true"
          data-slot="number-input-unit"
          className="pointer-events-none flex items-center pr-1.5 text-xs text-muted-foreground select-none"
        >
          {unit}
        </span>
      )}
      {/*
        The stepper column is 24px with its 1px divider on the left, so each
        button is 23px wide; with a 13px caret that leaves exactly 5px on
        either side, and the halves (17px tall at h-9, 15px at h-8) leave
        2px or 1px above and below. Odd button and caret sizes keep both
        offsets whole pixels: a half-pixel offset (the old 19px button and
        12px caret) got snapped to the right and the caret sat off-center.
      */}
      <div
        data-slot="number-input-steppers"
        className="flex w-6 shrink-0 flex-col border-l border-input"
      >
        <StepperButton
          direction="up"
          label={stepperLabel === undefined ? "Increase" : `Increase ${stepperLabel}`}
          disabled={disabled === true || isAtMax}
          onStep={(isLarge) => {
            inputRef.current?.focus();
            run({ type: "stepper", direction: 1, shiftKey: isLarge });
          }}
        />
        <StepperButton
          direction="down"
          label={stepperLabel === undefined ? "Decrease" : `Decrease ${stepperLabel}`}
          disabled={disabled === true || isAtMin}
          onStep={(isLarge) => {
            inputRef.current?.focus();
            run({ type: "stepper", direction: -1, shiftKey: isLarge });
          }}
        />
      </div>
    </div>
  );
}

function StepperButton({
  direction,
  label,
  disabled,
  onStep,
}: {
  direction: "up" | "down";
  label: string;
  disabled: boolean;
  onStep: (isLarge: boolean) => void;
}) {
  const Icon = direction === "up" ? ChevronUpIcon : ChevronDownIcon;
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      disabled={disabled}
      data-slot={`number-input-${direction}`}
      className={cn(
        "flex flex-1 items-center justify-center text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40 dark:hover:bg-input/50",
        direction === "up" ? "rounded-tr-[calc(var(--radius-lg)-1px)]" : "rounded-br-[calc(var(--radius-lg)-1px)]",
      )}
      /*
        Keep focus where it is (the input) so a run of clicks stays one
        gesture; the click handler focuses the input itself.
      */
      onPointerDown={(event) => event.preventDefault()}
      onClick={(event) => onStep(event.shiftKey)}
    >
      <Icon className="size-[13px] shrink-0" aria-hidden="true" />
    </button>
  );
}

export { NumberInput };
