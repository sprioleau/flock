"use client";

import { useRef, useState } from "react";
import { PlusIcon, XIcon } from "lucide-react";
import { EmptyState } from "@/components/ui/async-state";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { ColorPickerPopover } from "../property-panel/ColorPickerPopover";
import {
  BRAND_COLOR_CATEGORIES,
  BRAND_COLOR_CATEGORY_LABELS,
  MAX_BRAND_COLORS,
  MAX_BRAND_COLOR_NAME_LENGTH,
  describeHexColor,
  sortBrandColorsForDisplay,
  type BrandColor,
  type BrandColorCategory,
} from "@/lib/brand-kit";
import { buildBrandColorId } from "@/lib/brand-kit-reconcile";

/*
  The kit's editable palette (brand-kit-user-control §3) — the answer to "if
  the human disagrees with the color the agent selected, they must be able to
  change it". Three labeled groups (primary / secondary / accent), each row a
  swatch, a hex, a name and a remove; "Add color" per group.

  WHAT EDITING A COLOR DOES, honestly (§3.5): the palette is a curated source
  for the color picker and for the agent — it is NOT a token layer. Blocks
  store literal hex values, so changing a color here repaints nothing already
  placed. The hint under the section says exactly that, because "edit the
  brand color" otherwise sounds like it should repaint drafts and it will not.

  Interaction: local draft state gives instant feedback (dragging the color
  well repaints the swatch immediately, never debounced), and the write
  happens on commit — blur, Enter, select change, add, remove — as ONE
  updateBrandColors mutation carrying the whole array.
*/
export function BrandColorsEditor({
  colors,
  isBusy,
  onCommit,
}: {
  colors: BrandColor[];
  isBusy: boolean;
  onCommit: (colors: BrandColor[]) => void;
}) {
  const [draftColors, setDraftColors] = useState<BrandColor[]>(() =>
    sortBrandColorsForDisplay(colors),
  );
  /*
    Reactive resync: a save, a re-scrape, or another tab's edit re-seeds the
    draft. Serialized comparison keeps this from fighting local typing —
    `colors` is a fresh array identity on every render, so comparing the value
    is what makes "did it actually change?" answerable.
  */
  //
  /*
    Adjusted DURING RENDER rather than in an effect. React re-runs this
    component immediately with the new state before touching the DOM, so the
    user never sees the stale draft; an effect would paint the old colors
    first and then overwrite them, which is the cascading render the
    react-hooks/set-state-in-effect rule is pointing at.
  */
  const serializedColors = JSON.stringify(colors);
  const [seededFrom, setSeededFrom] = useState(serializedColors);
  if (seededFrom !== serializedColors) {
    setSeededFrom(serializedColors);
    setDraftColors(sortBrandColorsForDisplay(colors));
  }

  const commit = (nextColors: BrandColor[]): void => {
    setDraftColors(nextColors);
    onCommit(nextColors);
  };

  /*
    The palette a picker drag has produced but not saved yet: the picker
    repaints live while dragging, and the save waits for the gesture's end
    (pointer release, swatch pick or closing the popover).
  */
  const pendingPickRef = useRef<BrandColor[] | null>(null);

  const patchColor = ({ id, patch }: { id: string; patch: Partial<BrandColor> }): BrandColor[] =>
    draftColors.map((color) => (color.id === id ? { ...color, ...patch } : color));

  const addColor = (category: BrandColorCategory): void => {
    const hex = "#888888";
    /*
      Ids must stay unique even when two slots start from the same swatch.
    */
    const baseId = buildBrandColorId(hex);
    const takenIds = new Set(draftColors.map((color) => color.id));
    let id = baseId;
    let suffix = 2;
    while (takenIds.has(id)) {
      id = `${baseId}-${suffix}`;
      suffix += 1;
    }
    commit([
      ...draftColors,
      {
        id,
        hex,
        name: describeHexColor(hex),
        category,
        orderIndex: draftColors.filter((color) => color.category === category).length,
        origin: "user",
      },
    ]);
  };

  const isAtCap = draftColors.length >= MAX_BRAND_COLORS;

  return (
    <div className="flex flex-col gap-6" data-testid="brand-kit-colors-editor">
      {BRAND_COLOR_CATEGORIES.map((category) => {
        const groupColors = draftColors.filter((color) => color.category === category);
        return (
          <div key={category} className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">
                {BRAND_COLOR_CATEGORY_LABELS[category]}
              </span>
              {/*
                At the cap (brand-workspace-21) Add stays put but reads as
                clearly unavailable, with the reason on hover and the count
                beside it, instead of a faint inert button.
              */}
              {isAtCap ? (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">
                    {draftColors.length} of {MAX_BRAND_COLORS} colors
                  </span>
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            variant="outline"
                            aria-disabled="true"
                            className="cursor-not-allowed text-muted-foreground hover:bg-background"
                            data-testid={`brand-kit-color-add-${category}`}
                          />
                        }
                      >
                        <PlusIcon />
                        Add
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        A kit holds up to {MAX_BRAND_COLORS} colors. Remove one to add another.
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </div>
              ) : (
                <Button
                  variant="outline"
                  onClick={() => addColor(category)}
                  disabled={isBusy}
                  data-testid={`brand-kit-color-add-${category}`}
                >
                  <PlusIcon />
                  Add
                </Button>
              )}
            </div>
            {groupColors.length === 0 ? (
              <EmptyState
                align="start"
                className="py-3"
                title={`No ${BRAND_COLOR_CATEGORY_LABELS[category].toLowerCase()} colors yet`}
              />
            ) : (
              /*
                Rows sit further apart (12px) than the controls inside a row
                (6px), so each color reads as one unit.
              */
              <ul className="flex flex-col gap-3">
                {groupColors.map((color) => (
                  <li
                    key={color.id}
                    className="flex items-center gap-1.5"
                    data-testid={`brand-kit-color-row-${color.id}`}
                  >
                    {/*
                      Flock's one color picker (the same popover as every
                      other color field), without the email and brand rows:
                      this IS the brand palette. Drags repaint live and save
                      once at the gesture's end.
                    */}
                    <ColorPickerPopover
                      color={color.hex}
                      ariaLabel={`${color.name} color value`}
                      showSwatches={false}
                      isDisabled={isBusy}
                      triggerClassName="size-9 rounded-lg"
                      onPick={(hex) => {
                        const next = patchColor({ id: color.id, patch: { hex } });
                        pendingPickRef.current = next;
                        setDraftColors(next);
                      }}
                      onGestureEnd={() => {
                        const pending = pendingPickRef.current;
                        pendingPickRef.current = null;
                        if (pending !== null) {
                          commit(pending);
                        }
                      }}
                      testId={`brand-kit-color-swatch-${color.id}`}
                    />
                    <Input
                      type="text"
                      value={color.name}
                      maxLength={MAX_BRAND_COLOR_NAME_LENGTH}
                      aria-label={`Name for ${color.hex}`}
                      placeholder="Name this color"
                      className="min-w-0 flex-1 text-sm"
                      onChange={(event) =>
                        setDraftColors(
                          patchColor({ id: color.id, patch: { name: event.target.value } }),
                        )
                      }
                      onBlur={() => commit(draftColors)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.currentTarget.blur();
                        }
                      }}
                      disabled={isBusy}
                      data-testid={`brand-kit-color-name-${color.id}`}
                    />
                    <Input
                      type="text"
                      value={color.hex}
                      aria-label={`Hex value for ${color.name}`}
                      className="w-28 shrink-0 font-mono text-sm"
                      onChange={(event) =>
                        setDraftColors(patchColor({ id: color.id, patch: { hex: event.target.value } }))
                      }
                      onBlur={() => commit(draftColors)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.currentTarget.blur();
                        }
                      }}
                      disabled={isBusy}
                      data-testid={`brand-kit-color-hex-${color.id}`}
                    />
                    <Select
                      value={color.category}
                      onValueChange={(value) =>
                        commit(
                          patchColor({
                            id: color.id,
                            patch: { category: value as BrandColorCategory },
                          }),
                        )
                      }
                      disabled={isBusy}
                    >
                      <SelectTrigger
                        className="w-32 shrink-0"
                        aria-label={`Category for ${color.name}`}
                        data-testid={`brand-kit-color-category-${color.id}`}
                      >
                        <SelectValue>
                          {(value: BrandColorCategory) => BRAND_COLOR_CATEGORY_LABELS[value]}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {BRAND_COLOR_CATEGORIES.map((option) => (
                          <SelectItem key={option} value={option}>
                            {BRAND_COLOR_CATEGORY_LABELS[option]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="shrink-0 text-muted-foreground"
                      aria-label={`Remove ${color.name}`}
                      onClick={() =>
                        commit(draftColors.filter((candidate) => candidate.id !== color.id))
                      }
                      disabled={isBusy}
                      data-testid={`brand-kit-color-remove-${color.id}`}
                    >
                      <XIcon className="size-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      <p className="text-sm text-muted-foreground">
        These colors show up in every color picker. Changing one updates your palette — drafts
        already using the old color keep it until you restyle them.
      </p>
    </div>
  );
}
