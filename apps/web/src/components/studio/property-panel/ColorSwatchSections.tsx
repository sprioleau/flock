"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { ChevronDownIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useBrandColorPalette } from "../brand-kit/useBrandColorPalette";
import { useEmailColors } from "./useEmailColors";

/*
  The swatch half of Flock's one color picker (option B of the unified
  picker): under the picker square, "In this email" (an optional
  transparent chip, then up to 8 colors the draft already uses, most used
  first) and "Brand" (the kit's 3 or 4 core colors, named, with the rest
  one click away under "All brand colors").

  Shared by the property-panel popover and the text bubble menu, so every
  color control in the editor offers the same colors in the same places.
  Picks go straight to `onPick`; `null` means transparent.

  Speed: the current color is ringed, and the arrow keys move between chips
  in a section (Enter or Space applies, as on any button).
*/

export const CHECKERBOARD_BACKGROUND = "repeating-conic-gradient(#d4d4d8 0 25%, #ffffff 0 50%) 0 0 / 8px 8px";

function sameColor(a: string | null, b: string | null): boolean {
  return a !== null && b !== null && a.toLowerCase() === b.toLowerCase();
}

/*
  Left/Right (and Up/Down) walk the chips of one row; Home/End jump.
*/
function moveFocusAcrossChips(event: KeyboardEvent<HTMLDivElement>): void {
  const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
  if (!keys.includes(event.key)) {
    return;
  }
  const chips = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-swatch]")];
  const index = chips.indexOf(document.activeElement as HTMLButtonElement);
  if (index === -1 || chips.length === 0) {
    return;
  }
  event.preventDefault();
  const last = chips.length - 1;
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? last
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? Math.max(0, index - 1)
          : Math.min(last, index + 1);
  chips[next]?.focus();
}

interface ColorSwatchSectionsProps {
  /*
    The color the field shows now (#rrggbb), or null when it is transparent.
  */
  currentColor: string | null;
  allowTransparent?: boolean;
  onPick: (color: string | null) => void;
  /*
    In the text bubble menu a pointer press must not move focus out of the
    editor, or the selection the color applies to is lost.
  */
  keepsEditorFocus?: boolean;
}

export function ColorSwatchSections({
  currentColor,
  allowTransparent = false,
  onPick,
  keepsEditorFocus = false,
}: ColorSwatchSectionsProps) {
  const emailColors = useEmailColors();
  const { core: brandColors, all: allBrandColors } = useBrandColorPalette();
  const [isShowingAllBrandColors, setIsShowingAllBrandColors] = useState(false);
  const extraBrandColors = allBrandColors.filter(
    (swatch) => !brandColors.some((core) => sameColor(core.color, swatch.color)),
  );
  const holdFocus = keepsEditorFocus
    ? (event: PointerEvent<HTMLElement>) => event.preventDefault()
    : undefined;

  // Chips fill their row: as many 28px-minimum columns as fit, stretched to
  // the container's width, so a row wraps at the same count as the text
  // popover's basics grid (six there) and never leaves a ragged gap.
  const chipClassName = (isCurrent: boolean) =>
    cn(
      "aspect-square w-full min-w-0 cursor-pointer rounded-md border border-black/10 transition-transform outline-none hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring dark:border-white/15",
      isCurrent && "ring-2 ring-primary ring-offset-1 ring-offset-background",
    );

  const hasEmailRow = allowTransparent || emailColors.length > 0;

  return (
    <div className="flex flex-col gap-4" data-testid="color-swatch-sections">
      {hasEmailRow && (
        <div className="flex flex-col gap-2">
          <span className="type-caption font-medium text-muted-foreground">In this email</span>
          <div
            role="group"
            aria-label="Colors in this email"
            className="grid grid-cols-[repeat(auto-fill,minmax(28px,1fr))] gap-1.5"
            onKeyDown={moveFocusAcrossChips}
          >
            {allowTransparent && (
              <button
                type="button"
                data-swatch
                title="Transparent"
                aria-label="Transparent"
                aria-pressed={currentColor === null}
                className={chipClassName(currentColor === null)}
                style={{ background: CHECKERBOARD_BACKGROUND }}
                onPointerDown={holdFocus}
                onClick={() => onPick(null)}
                data-testid="color-swatch-transparent"
              />
            )}
            {emailColors.map((color) => (
              <button
                key={color}
                type="button"
                data-swatch
                title={color}
                aria-label={`Use ${color} from this email`}
                aria-pressed={sameColor(currentColor, color)}
                className={chipClassName(sameColor(currentColor, color))}
                style={{ backgroundColor: color }}
                onPointerDown={holdFocus}
                onClick={() => onPick(color)}
                data-testid={`email-color-swatch-${color.slice(1)}`}
              />
            ))}
          </div>
        </div>
      )}
      {brandColors.length > 0 && (
        <div className="flex flex-col gap-2" data-testid="brand-color-swatches">
          <span className="type-caption font-medium text-muted-foreground">Brand</span>
          <div
            role="group"
            aria-label="Brand colors"
            className="flex flex-wrap items-center gap-1.5"
            onKeyDown={moveFocusAcrossChips}
          >
            {brandColors.map(({ color, label }) => (
              <button
                key={color}
                type="button"
                data-swatch
                title={`${label} (${color})`}
                aria-label={`Use brand color ${label}`}
                aria-pressed={sameColor(currentColor, color)}
                className={cn(
                  "flex h-7 max-w-full cursor-pointer items-center gap-1.5 rounded-md border bg-background py-0 pr-2 pl-1 text-xs font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                  sameColor(currentColor, color) && "ring-2 ring-primary ring-offset-1 ring-offset-background",
                )}
                onPointerDown={holdFocus}
                onClick={() => onPick(color)}
                data-testid={`brand-color-swatch-${color.slice(1)}`}
              >
                <span
                  aria-hidden
                  className="size-4.5 shrink-0 rounded border border-black/10 dark:border-white/15"
                  style={{ backgroundColor: color }}
                />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>
          {extraBrandColors.length > 0 && (
            <>
              <button
                type="button"
                aria-expanded={isShowingAllBrandColors}
                className="flex w-fit cursor-pointer items-center gap-1 rounded text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                onPointerDown={holdFocus}
                onClick={() => setIsShowingAllBrandColors((isShowing) => !isShowing)}
                data-testid="brand-color-show-all"
              >
                All brand colors ({allBrandColors.length})
                <ChevronDownIcon
                  aria-hidden
                  className={cn("size-3.5 transition-transform", isShowingAllBrandColors && "rotate-180")}
                />
              </button>
              {isShowingAllBrandColors && (
                <div
                  role="group"
                  aria-label="All brand colors"
                  className="grid grid-cols-[repeat(auto-fill,minmax(28px,1fr))] gap-1.5"
                  onKeyDown={moveFocusAcrossChips}
                >
                  {extraBrandColors.map(({ color, label }) => (
                    <button
                      key={color}
                      type="button"
                      data-swatch
                      title={`${label} (${color})`}
                      aria-label={`Use brand color ${label}`}
                      aria-pressed={sameColor(currentColor, color)}
                      className={chipClassName(sameColor(currentColor, color))}
                      style={{ backgroundColor: color }}
                      onPointerDown={holdFocus}
                      onClick={() => onPick(color)}
                      data-testid={`brand-color-extra-swatch-${color.slice(1)}`}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
