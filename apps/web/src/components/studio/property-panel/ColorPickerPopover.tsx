"use client";

import { useState } from "react";
import { HexColorPicker } from "react-colorful";
import { PipetteIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { CHECKERBOARD_BACKGROUND, ColorSwatchSections } from "./ColorSwatchSections";
import { useLiveDraft } from "./useLiveDraft";

/*
  Flock's one color picker, behind every color swatch (the unified picker,
  option B): saturation/brightness area + hue slider (react-colorful), an
  eyedropper (native EyeDropper API, feature-detected), hex + R/G/B inputs,
  then the swatch sections: "In this email" (with a transparent chip where
  the field allows it) and the brand's core colors (ColorSwatchSections).

  Commit semantics mirror the panel's live-draft philosophy exactly:
  `onPick` fires continuously (dragging the picker repaints the canvas in
  real time — never debounced) and `onGestureEnd` marks undo-gesture
  boundaries (pointer release, eyedropper pick, swatch click, popover
  close), so one drag = one undo step via the store's coalescing.
*/

/*
  Native EyeDropper API (Chromium); feature-detected, hidden elsewhere.
*/
interface EyeDropperResult {
  sRGBHex: string;
}
type EyeDropperConstructor = new () => { open: () => Promise<EyeDropperResult> };

function getEyeDropperConstructor(): EyeDropperConstructor | null {
  if (typeof window === "undefined") {
    return null;
  }
  const candidate = (window as { EyeDropper?: EyeDropperConstructor }).EyeDropper;
  return candidate ?? null;
}

/*
  Parse #rrggbb / #rgb into channels; null otherwise.
*/
function hexToRgb(hex: string): [number, number, number] | null {
  const bare = hex.trim().replace(/^#/, "");
  const isShort = /^[0-9a-f]{3}$/i.test(bare);
  if (!isShort && !/^[0-9a-f]{6}$/i.test(bare)) {
    return null;
  }
  const full = isShort ? [...bare].map((digit) => digit + digit).join("") : bare;
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

function rgbToHex(rgb: [number, number, number]): string {
  return `#${rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

export interface ColorPickerPopoverProps {
  /*
    The effective #rrggbb the swatch shows and the picker starts from.
  */
  color: string;
  ariaLabel: string;
  /*
    Live commit — called continuously while dragging (instant apply).
  */
  onPick: (color: string) => void;
  /*
    Undo-gesture boundary (the field's endCoalescing).
  */
  onGestureEnd: () => void;
  /*
    True when the field is transparent now: the trigger shows a checkerboard
    and the transparent chip is ringed.
  */
  isTransparent?: boolean;
  /*
    Given only where transparent is a real value for the field (an unset
    row, column, text or image background shows what is behind it). Adds the
    transparent chip.
  */
  onPickTransparent?: () => void;
  /*
    False where the email and brand rows make no sense (editing the brand
    kit's own colors): the popover is the picker alone.
  */
  showSwatches?: boolean;
  triggerClassName?: string;
  isDisabled?: boolean;
  testId?: string;
}

export function ColorPickerPopover({
  color,
  ariaLabel,
  onPick,
  onGestureEnd,
  isTransparent = false,
  onPickTransparent,
  showSwatches = true,
  triggerClassName,
  isDisabled = false,
  testId = "color-picker-trigger",
}: ColorPickerPopoverProps) {
  const [isOpen, setIsOpen] = useState(false);
  const eyeDropperConstructor = getEyeDropperConstructor();

  /*
    Hex text drafting: live-commits valid hex, resyncs on blur (same hook as
    the panel's fields, so mid-typing invalid text never fights the input).
  */
  const hexDraft = useLiveDraft<string>({
    value: color,
    onCommit: (next) => {
      const rgb = hexToRgb(next);
      if (rgb !== null) {
        onPick(rgbToHex(rgb));
      }
    },
    onGestureEnd,
  });

  const rgb = hexToRgb(color) ?? [0, 0, 0];

  const commitChannel = (channelIndex: 0 | 1 | 2, rawValue: string): void => {
    if (rawValue.trim() === "") {
      return; /* mid-edit emptiness — keep the last committed value */
    }
    const channel = Math.min(255, Math.max(0, Math.round(Number(rawValue))));
    if (Number.isNaN(channel)) {
      return;
    }
    const next: [number, number, number] = [...rgb];
    next[channelIndex] = channel;
    onPick(rgbToHex(next));
  };

  const pickWithEyeDropper = async (): Promise<void> => {
    if (eyeDropperConstructor === null) {
      return;
    }
    try {
      const result = await new eyeDropperConstructor().open();
      const rgbFromDropper = hexToRgb(result.sRGBHex);
      if (rgbFromDropper !== null) {
        onPick(rgbToHex(rgbFromDropper));
        onGestureEnd(); /* an eyedropper pick is one complete gesture */
      }
    } catch {
      /*
        User dismissed the eyedropper — nothing to commit.
      */
    }
  };

  return (
    <Popover
      open={isOpen}
      onOpenChange={(nextIsOpen) => {
        setIsOpen(nextIsOpen);
        if (!nextIsOpen) {
          onGestureEnd(); /* closing (outside click/Escape) ends the gesture */
        }
      }}
    >
      <PopoverTrigger
        aria-label={ariaLabel}
        title="Pick a color"
        className={cn(
          "size-8 shrink-0 cursor-pointer rounded-md border border-input focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50",
          triggerClassName,
        )}
        style={{ background: isTransparent ? CHECKERBOARD_BACKGROUND : color }}
        disabled={isDisabled}
        data-testid={testId}
      />
      <PopoverContent className="flex w-72 flex-col gap-2.5" data-testid="color-picker-popover">
        {/*
          Pointer release on the picker area = the drag gesture's end.
          The sizes are marked important: react-colorful injects an
          unlayered 200px rule that beats Tailwind's layered utilities, so
          without it the square never fills the popover's width.
        */}
        <div onPointerUp={onGestureEnd} className="[&_.react-colorful]:h-44! [&_.react-colorful]:w-full!">
          <HexColorPicker color={color} onChange={onPick} />
        </div>
        <div className="flex items-center gap-1.5">
          {eyeDropperConstructor !== null && (
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label="Pick a color from the screen"
              title="Pick a color from the screen"
              onClick={() => void pickWithEyeDropper()}
              data-testid="color-picker-eyedropper"
            >
              <PipetteIcon />
            </Button>
          )}
          <Input
            value={hexDraft.draft}
            onChange={(event) => hexDraft.setDraft(event.target.value)}
            onFocus={hexDraft.handleFocus}
            onBlur={hexDraft.handleBlur}
            aria-label="Hex color"
            spellCheck={false}
            className="h-8 flex-1 font-mono text-xs"
            data-testid="color-picker-hex-input"
          />
        </div>
        <div className="flex items-center gap-1.5">
          {(["R", "G", "B"] as const).map((channelLabel, channelIndex) => (
            <label key={channelLabel} className="flex min-w-0 flex-1 items-center gap-1">
              <span className="type-caption font-medium text-muted-foreground">{channelLabel}</span>
              <NumberInput
                size="sm"
                min={0}
                max={255}
                value={rgb[channelIndex]}
                onValueChange={(next) => {
                  if (next !== undefined) {
                    commitChannel(channelIndex as 0 | 1 | 2, String(next));
                  }
                }}
                onGestureEnd={onGestureEnd}
                aria-label={`${channelLabel === "R" ? "Red" : channelLabel === "G" ? "Green" : "Blue"} channel`}
                stepperLabel={`${channelLabel === "R" ? "red" : channelLabel === "G" ? "green" : "blue"} channel`}
                data-testid={`color-picker-channel-${channelLabel.toLowerCase()}`}
              />
            </label>
          ))}
        </div>
        {showSwatches && (
          <div className="border-t pt-2.5">
            <ColorSwatchSections
              currentColor={isTransparent ? null : color}
              allowTransparent={onPickTransparent !== undefined}
              onPick={(swatchColor) => {
                if (swatchColor === null) {
                  onPickTransparent?.();
                } else {
                  onPick(swatchColor);
                }
                onGestureEnd(); /* a swatch pick is one complete gesture */
              }}
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
