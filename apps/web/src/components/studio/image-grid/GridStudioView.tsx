"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ChevronDownIcon,
  DicesIcon,
  FlipHorizontal2Icon,
  FlipVertical2Icon,
  ImageDownIcon,
  ImagesIcon,
  LayoutPanelTopIcon,
  PlusIcon,
  Loader2,
  Redo2Icon,
  RotateCwIcon,
  ShuffleIcon,
  Undo2Icon,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PanelSectionHeading } from "@/components/studio/PanelSectionHeading";
import { ColorPickerPopover } from "@/components/studio/property-panel/ColorPickerPopover";
import { cn } from "@/lib/utils";
import {
  buildGridFromPreset,
  findPresetById,
  flipGridHorizontal,
  flipGridVertical,
  getCell,
  GRID_PRESETS,
  listGridImages,
  matchGridPreset,
  mergeCell,
  addressAfterMerge,
  randomizeLayout,
  rememberGridImages,
  rotateGridClockwise,
  setCellImage,
  shuffleGrid,
  splitCell,
  swapCellImages,
  type GridCellAddress,
  type GridImage,
  type GridPreset,
  type ImageGrid,
} from "@/lib/image-grid/grid-model";
import { GRID_ASPECTS, getGridAspectRatio, layoutGrid, type GridAspectId, type GridStyle } from "@/lib/image-grid/grid-geometry";
import { ASSET_DRAG_MIME, GridCanvas } from "./GridCanvas";

/*
  The image grid studio's body: layouts and the library on the left, the
  grid in the middle, its properties on the right with Export at the foot.
  Pure presentation over props, so the Convex-backed dialog
  (ImageGridStudio) and tests can both drive it.
*/

/*
  The grid is laid out at the email's content width; everything in pixels
  (lines, padding, corners) is in these email pixels.
*/
/*
  The studio fills a workspace dialog edge to edge: the header gets a divider
  and the body's panels run to the dialog's edges, like Flock's editor.
*/
export const GRID_STUDIO_DIALOG_CLASS =
  "h-[min(90vh,52rem)] max-h-[90vh] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0 sm:max-w-[min(80rem,calc(100%-3rem))]";
export const GRID_STUDIO_HEADER_CLASS = "items-center border-b px-(--dialog-inset) py-3 [&>div:first-child]:pt-0";

export const GRID_EMAIL_WIDTH = 600;

export interface GridStudioAsset {
  id: string;
  url: string;
  name: string;
  alt: string;
}

export interface GridStudioState {
  grid: ImageGrid;
  aspect: GridAspectId;
  style: GridStyle;
}

export type GridExportTarget = "blocks" | "image";

const DEFAULT_STYLE: GridStyle = { gap: 8, padding: 0, radius: 0, lineColor: null };

export function createInitialGridState(images: GridImage[]): GridStudioState {
  return {
    grid: buildGridFromPreset(findPresetById("three-one-split")!, images),
    aspect: "3:2",
    style: DEFAULT_STYLE,
  };
}

const RAINBOW =
  "conic-gradient(from 90deg, #f43f5e, #f59e0b, #84cc16, #06b6d4, #6366f1, #d946ef, #f43f5e)";

const CHECKERBOARD =
  "repeating-conic-gradient(color-mix(in oklab, var(--color-muted-foreground) 45%, transparent) 0% 25%, transparent 0% 50%) 50% / 8px 8px";

/* ------------------------------------------------------------------ */
/* Undo trail                                                          */
/* ------------------------------------------------------------------ */

function useUndoableState<T>(initial: () => T) {
  const [history, setHistory] = useState<{ past: T[]; present: T; future: T[] }>(() => ({
    past: [],
    present: initial(),
    future: [],
  }));
  const gestureOpen = useRef(false);

  /*
    A gesture (a line drag, a slider drag) records ONE undo step: the state
    from before its first change.
  */
  const update = useCallback((next: T, { isGesture = false }: { isGesture?: boolean } = {}) => {
    const isNewStep = !isGesture || !gestureOpen.current;
    gestureOpen.current = isGesture;
    setHistory((current) => ({
      past: isNewStep ? [...current.past.slice(-49), current.present] : current.past,
      present: next,
      future: isNewStep ? [] : current.future,
    }));
  }, []);

  const endGesture = useCallback(() => {
    gestureOpen.current = false;
  }, []);

  const undo = useCallback(() => {
    setHistory((current) =>
      current.past.length === 0
        ? current
        : {
            past: current.past.slice(0, -1),
            present: current.past[current.past.length - 1]!,
            future: [current.present, ...current.future],
          },
    );
  }, []);

  const redo = useCallback(() => {
    setHistory((current) =>
      current.future.length === 0
        ? current
        : {
            past: [...current.past, current.present],
            present: current.future[0]!,
            future: current.future.slice(1),
          },
    );
  }, []);

  return {
    present: history.present,
    update,
    endGesture,
    undo,
    redo,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
  };
}

/* ------------------------------------------------------------------ */
/* Small pieces                                                        */
/* ------------------------------------------------------------------ */

function PresetThumbnail({ preset }: { preset: GridPreset }) {
  const grid = useMemo(() => buildGridFromPreset(preset), [preset]);
  const layout = layoutGrid({ grid, style: { gap: 3, padding: 0 }, width: 60, height: 40 });
  return (
    <span aria-hidden className="relative block aspect-[3/2] w-full">
      {layout.cells.map((cell) => (
        <span
          key={`${cell.trackIndex}-${cell.cellIndex}`}
          className="absolute rounded-[2px] bg-muted-foreground/30"
          style={{
            left: `${(cell.rect.x / 60) * 100}%`,
            top: `${(cell.rect.y / 40) * 100}%`,
            width: `${(cell.rect.width / 60) * 100}%`,
            height: `${(cell.rect.height / 40) * 100}%`,
          }}
        />
      ))}
    </span>
  );
}

function SliderField({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  onCommit: () => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex h-5 items-center justify-between gap-2 text-xs">
        <p className="font-medium text-muted-foreground">{label}</p>
        <span className="tabular-nums text-foreground">{value}px</span>
      </div>
      <Slider
        value={value}
        min={min}
        max={max}
        step={step}
        aria-label={label}
        aria-valuetext={`${value} pixels`}
        onValueChange={(next) => onChange(next as number)}
        onValueCommitted={onCommit}
      />
    </div>
  );
}

function Swatch({
  color,
  label,
  isSelected,
  isCompact = false,
  onSelect,
}: {
  color: string | null;
  label: string;
  isSelected: boolean;
  isCompact?: boolean;
  onSelect: () => void;
}) {
  return (
    <IconButtonTooltip label={label} delay={150}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={isSelected}
        onClick={onSelect}
        className={cn(
          "shrink-0 cursor-pointer rounded-md border border-input outline-none focus-visible:ring-2 focus-visible:ring-ring",
          isCompact ? "size-6" : "size-8",
          isSelected && "ring-2 ring-primary ring-offset-2 ring-offset-background",
        )}
        style={{ background: color ?? CHECKERBOARD }}
      />
    </IconButtonTooltip>
  );
}

function SwatchRow({
  label,
  colors,
  value,
  allowTransparent,
  customFallback,
  isCompact = false,
  onChange,
  onCommit,
}: {
  label: string;
  colors: readonly string[];
  value: string | null;
  allowTransparent: boolean;
  customFallback: string;
  isCompact?: boolean;
  onChange: (value: string | null) => void;
  onCommit: () => void;
}) {
  const normalized = colors.map((color) => color.toLowerCase());
  const isCustom = value !== null && !normalized.includes(value.toLowerCase());
  return (
    <div className={cn(!isCompact && "space-y-1.5")} role="group" aria-label={label}>
      <p className={cn("text-xs font-medium text-muted-foreground", isCompact && "sr-only")}>{label}</p>
      <div className={cn("flex flex-wrap items-center", isCompact ? "gap-1" : "gap-1.5")}>
        {allowTransparent && (
          <Swatch color={null} label="Transparent" isCompact={isCompact} isSelected={value === null} onSelect={() => { onChange(null); onCommit(); }} />
        )}
        {colors.map((color) => (
          <Swatch
            key={color}
            color={color}
            label={color}
            isCompact={isCompact}
            isSelected={value !== null && value.toLowerCase() === color.toLowerCase()}
            onSelect={() => {
              onChange(color);
              onCommit();
            }}
          />
        ))}
        <IconButtonTooltip label="Pick your own color" delay={150}>
          <span
            className={cn(
              "relative inline-flex rounded-md",
              isCompact && "[&_button]:size-6",
              isCustom && "ring-2 ring-primary ring-offset-2 ring-offset-background",
            )}
          >
            <ColorPickerPopover
              color={value ?? customFallback}
              ariaLabel={`${label}: pick your own color`}
              onPick={(color) => onChange(color)}
              onGestureEnd={onCommit}
            />
            {!isCustom && (
              <span
                aria-hidden
                className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-md"
                style={{ background: RAINBOW }}
              >
                <PlusIcon className="size-3.5 rounded-full bg-background/90 p-0.5 text-foreground" />
              </span>
            )}
          </span>
        </IconButtonTooltip>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The view                                                            */
/* ------------------------------------------------------------------ */

export function GridStudioView({
  initialState,
  assets,
  isLoadingAssets = false,
  draftColors,
  isUploading = false,
  exportingTarget = null,
  onUploadFiles,
  onExport,
  onStateChange,
}: {
  initialState: GridStudioState;
  assets: readonly GridStudioAsset[];
  isLoadingAssets?: boolean;
  /*
    Colors in use in the draft (section and content backgrounds), offered
    for the preview background and the line color.
  */
  draftColors: readonly string[];
  isUploading?: boolean;
  exportingTarget?: GridExportTarget | null;
  onUploadFiles?: (files: File[]) => void;
  onExport: (target: GridExportTarget, state: GridStudioState) => void;
  onStateChange?: (state: GridStudioState) => void;
}) {
  const history = useUndoableState<GridStudioState>(() => initialState);
  const state = history.present;
  const { grid, style, aspect } = state;
  const [selected, setSelected] = useState<GridCellAddress | null>(null);
  const [previewColor, setPreviewColor] = useState<string>(draftColors[0] ?? "#ffffff");
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const width = GRID_EMAIL_WIDTH;
  const height = Math.round(width / getGridAspectRatio(aspect));
  const { stageRef, width: surfaceWidth } = useFittedWidth({ aspect: getGridAspectRatio(aspect), maxWidth: 900 });
  const activePreset = matchGridPreset(grid);
  const usedUrls = new Set(listGridImages(grid).flatMap((image) => (image === null ? [] : [image.url])));

  useEffect(() => {
    onStateChange?.(state);
  }, [state, onStateChange]);

  // Every photo placed this session, so a smaller layout does not lose any for good.
  const rememberedRef = useRef<GridImage[]>([]);
  useEffect(() => {
    rememberedRef.current = rememberGridImages({ grid, remembered: rememberedRef.current });
  }, [grid]);
  const layoutImages = () => rememberGridImages({ grid, remembered: rememberedRef.current });

  const setGrid = (next: ImageGrid, options?: { isGesture?: boolean }) => history.update({ ...state, grid: next }, options);
  const setStyle = (patch: Partial<GridStyle>, options?: { isGesture?: boolean }) =>
    history.update({ ...state, style: { ...style, ...patch } }, options);

  /*
    A library pick fills the selected cell, else the first empty one.
  */
  function placeAsset(asset: GridStudioAsset) {
    const image: GridImage = { url: asset.url, alt: asset.alt || asset.name, assetId: asset.id };
    let target = selected;
    if (target === null) {
      grid.tracks.some((track, trackIndex) =>
        track.cells.some((cell, cellIndex) => {
          if (cell.image === null) {
            target = { trackIndex, cellIndex };
            return true;
          }
          return false;
        }),
      );
    }
    if (target !== null) {
      setGrid(setCellImage({ grid, address: target, image }));
    }
  }

  /*
    Keyboard: undo and redo inside the studio, Escape clears the selection
    before the dialog's own Escape closes it.
  */
  function handleKeyDown(event: React.KeyboardEvent) {
    const isMod = event.metaKey || event.ctrlKey;
    if (isMod && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) {
        history.redo();
      } else {
        history.undo();
      }
    } else if (event.key === "Escape" && selected !== null) {
      event.stopPropagation();
      setSelected(null);
    }
  }

  const spareImage = (): GridImage | null => {
    const unused = assets.find((asset) => !usedUrls.has(asset.url));
    return unused === undefined ? null : { url: unused.url, alt: unused.alt || unused.name, assetId: unused.id };
  };

  const placeImage = (asset: GridStudioAsset) => placeAsset(asset);

  return (
    <div
      className="grid min-h-0 grid-cols-[minmax(0,1fr)_17.5rem] overflow-hidden rounded-b-xl"
      onKeyDown={handleKeyDown}
      data-testid="image-grid-studio"
    >
      {/* Working area: the editor's canvas background, the grid fitted to it */}
      <div
        ref={stageRef}
        className="canvas-dotted-background relative flex min-h-0 items-center justify-center overflow-hidden bg-neutral-200/70 px-10 pt-16 pb-10 dark:bg-black/40"
        onClick={() => setSelected(null)}
      >
        <div
          ref={toolbarRef}
          className="absolute top-3 left-3 z-10 flex items-center gap-0.5 rounded-lg bg-background p-1 shadow-sm ring-1 ring-foreground/10"
          onClick={(event) => event.stopPropagation()}
        >
          <LibraryPopover
            isOpen={isLibraryOpen}
            onOpenChange={setIsLibraryOpen}
            assets={assets}
            usedUrls={usedUrls}
            isLoading={isLoadingAssets}
            isUploading={isUploading}
            onUploadFiles={onUploadFiles}
            onPick={placeImage}
            anchorRef={toolbarRef}
          />
          <span aria-hidden className="mx-1 h-4 w-px bg-border" />
          <IconButtonTooltip label="Undo" delay={150}>
            <Button variant="ghost" size="icon-sm" aria-label="Undo" disabled={!history.canUndo} onClick={history.undo}>
              <Undo2Icon />
            </Button>
          </IconButtonTooltip>
          <IconButtonTooltip label="Redo" delay={150}>
            <Button variant="ghost" size="icon-sm" aria-label="Redo" disabled={!history.canRedo} onClick={history.redo}>
              <Redo2Icon />
            </Button>
          </IconButtonTooltip>
        </div>

        <div
          className="absolute top-3 right-3 z-10 flex items-center gap-2 rounded-lg bg-background py-2 pr-2 pl-3 shadow-sm ring-1 ring-foreground/10"
          onClick={(event) => event.stopPropagation()}
          data-testid="image-grid-preview-colors"
        >
          <span className="text-xs text-muted-foreground">Preview on</span>
          <SwatchRow
            label="Section color"
            colors={draftColors}
            value={previewColor}
            allowTransparent={false}
            customFallback={previewColor}
            isCompact
            onChange={(color) => setPreviewColor(color ?? "#ffffff")}
            onCommit={() => {}}
          />
        </div>

        <div
          className="shrink-0 rounded-sm shadow-md ring-1 ring-foreground/10 transition-colors"
          style={{ backgroundColor: previewColor, width: surfaceWidth, padding: surfaceWidth * SURFACE_PADDING }}
          data-testid="image-grid-preview-surface"
        >
          <GridCanvas
            grid={grid}
            style={style}
            width={width}
            height={height}
            backgroundColor={previewColor}
            selected={selected}
            onSelect={(address) => {
              setSelected(address);
              if (address !== null && getCell(grid, address)?.image == null) {
                setIsLibraryOpen(true);
              }
            }}
            onGridChange={(next) => setGrid(next, { isGesture: true })}
            onGestureEnd={history.endGesture}
            onSwap={(from, to) => setGrid(swapCellImages({ grid, from, to }))}
            onDropImage={(address, image) => setGrid(setCellImage({ grid, address, image }))}
            onSplit={(address) => setGrid(splitCell({ grid, address, image: spareImage() }))}
            onMerge={(address) => {
              setGrid(mergeCell(grid, address));
              setSelected(addressAfterMerge(grid, address));
            }}
            onClear={(address) => {
              const removed = getCell(grid, address)?.image;
              if (removed != null) {
                rememberedRef.current = rememberedRef.current.filter((image) => image.url !== removed.url);
                setGrid(setCellImage({ grid, address, image: null }));
              }
            }}
          />
        </div>
      </div>

      {/* Properties: layouts first, Export pinned at the foot */}
      <aside className="flex min-h-0 flex-col border-l bg-background">
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pt-3.5 pb-6 [mask-image:linear-gradient(to_bottom,black_calc(100%-1.25rem),transparent)]">
          <section className="space-y-2" aria-label="Layouts">
            <div className="flex items-center justify-between">
              <PanelSectionHeading>Layout</PanelSectionHeading>
              <IconButtonTooltip label="Random layout" delay={150}>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Random layout"
                  data-testid="image-grid-randomize"
                  onClick={() => {
                    setGrid(randomizeLayout({ grid, images: layoutImages() }).grid);
                    setSelected(null);
                  }}
                >
                  <DicesIcon />
                </Button>
              </IconButtonTooltip>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {GRID_PRESETS.map((preset) => (
                <IconButtonTooltip key={preset.id} label={preset.name} delay={300}>
                  <button
                    type="button"
                    aria-label={preset.name}
                    aria-pressed={activePreset?.id === preset.id}
                    data-testid={`image-grid-preset-${preset.id}`}
                    onClick={() => {
                      setGrid(buildGridFromPreset(preset, layoutImages()));
                      setSelected(null);
                    }}
                    className={cn(
                      "block w-full rounded-md border bg-background p-1.5 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                      activePreset?.id === preset.id && "border-primary ring-1 ring-primary",
                    )}
                  >
                    <PresetThumbnail preset={preset} />
                  </button>
                </IconButtonTooltip>
              ))}
            </div>
          </section>

          <section className="space-y-2" aria-label="Arrange">
            <PanelSectionHeading>Arrange</PanelSectionHeading>
            <div className="flex items-center gap-1">
              <ArrangeButton label="Rotate" onClick={() => setGrid(rotateGridClockwise(grid))}>
                <RotateCwIcon />
              </ArrangeButton>
              <ArrangeButton label="Flip horizontally" onClick={() => setGrid(flipGridHorizontal(grid))}>
                <FlipHorizontal2Icon />
              </ArrangeButton>
              <ArrangeButton label="Flip vertically" onClick={() => setGrid(flipGridVertical(grid))}>
                <FlipVertical2Icon />
              </ArrangeButton>
              <ArrangeButton label="Shuffle sizes" onClick={() => setGrid(shuffleGrid(grid))}>
                <ShuffleIcon />
              </ArrangeButton>
            </div>
          </section>

          <section className="space-y-2" aria-label="Shape">
            <PanelSectionHeading>Shape</PanelSectionHeading>
            <ToggleGroup
              aria-label="Shape"
              variant="outline"
              size="sm"
              spacing={0}
              className="w-full"
              value={[aspect]}
              onValueChange={(value: string[]) => {
                const next = GRID_ASPECTS.find((option) => option.id === value[0]);
                if (next !== undefined) {
                  history.update({ ...state, aspect: next.id });
                }
              }}
            >
              {GRID_ASPECTS.map((option) => (
                <ToggleGroupItem key={option.id} value={option.id} className="flex-1 text-[11px]">
                  {option.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </section>

          <section className="space-y-3" aria-label="Lines">
            <PanelSectionHeading>Lines</PanelSectionHeading>
            <SliderField
              label="Width"
              value={style.gap}
              min={0}
              max={24}
              onChange={(gap) => setStyle({ gap }, { isGesture: true })}
              onCommit={history.endGesture}
            />
            <SwatchRow
              label="Color"
              colors={draftColors}
              value={style.lineColor}
              allowTransparent
              customFallback="#ffffff"
              onChange={(lineColor) => setStyle({ lineColor }, { isGesture: true })}
              onCommit={history.endGesture}
            />
            <SliderField
              label="Padding"
              value={style.padding}
              min={0}
              max={32}
              onChange={(padding) => setStyle({ padding }, { isGesture: true })}
              onCommit={history.endGesture}
            />
            <SliderField
              label="Corners"
              value={style.radius}
              min={0}
              max={24}
              onChange={(radius) => setStyle({ radius }, { isGesture: true })}
              onCommit={history.endGesture}
            />
          </section>

        </div>

        <div className="border-t bg-muted/50 px-4 py-2.5">
          <ExportMenu exportingTarget={exportingTarget} onExport={(target) => onExport(target, state)} />
        </div>
      </aside>
    </div>
  );
}

/*
  The photo library, opened from the canvas toolbar or by clicking an empty
  tile. Non-modal so photos can be dragged out of it onto the grid; Base UI
  moves focus into it on open and back to the trigger on close.
*/
function LibraryPopover({
  isOpen,
  onOpenChange,
  assets,
  usedUrls,
  isLoading,
  isUploading,
  onUploadFiles,
  onPick,
  anchorRef,
}: {
  /*
    The whole canvas toolbar, so the popover lines up with its left edge
    rather than the Photos button inside it.
  */
  anchorRef: React.RefObject<HTMLDivElement | null>;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  assets: readonly GridStudioAsset[];
  usedUrls: ReadonlySet<string>;
  isLoading: boolean;
  isUploading: boolean;
  onUploadFiles?: (files: File[]) => void;
  onPick: (asset: GridStudioAsset) => void;
}) {
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const uploadButton =
    onUploadFiles === undefined ? null : (
      <>
        <input
          ref={uploadInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          tabIndex={-1}
          aria-label="Choose images to upload"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (files.length > 0) {
              onUploadFiles(files);
            }
          }}
        />
        <Button
          variant="outline"
          size="sm"
          disabled={isUploading}
          onClick={() => uploadInputRef.current?.click()}
          data-testid="image-grid-upload"
        >
          {isUploading ? <Loader2 className="animate-spin" /> : <Upload />}
          Upload
        </Button>
      </>
    );
  return (
    <Popover open={isOpen} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={<Button variant="ghost" size="sm" data-testid="image-grid-photos-trigger" aria-pressed={isOpen} />}
      >
        <ImagesIcon />
        Photos
      </PopoverTrigger>
      <PopoverContent anchor={anchorRef} align="start" sideOffset={6} className="flex w-80 flex-col gap-3" data-testid="image-grid-library-popover">
        <div className="flex items-center justify-between">
          <PanelSectionHeading>Library</PanelSectionHeading>
          {uploadButton}
        </div>
        {isLoading ? (
          <div className="grid grid-cols-4 gap-1.5">
            {Array.from({ length: 8 }, (_, index) => (
              <span key={index} className="aspect-square animate-pulse rounded-md bg-muted" />
            ))}
          </div>
        ) : assets.length === 0 ? (
          <div className="flex flex-col items-center gap-1 rounded-md border border-dashed px-4 py-8 text-center">
            <ImagesIcon className="size-5 text-muted-foreground" />
            <p className="text-xs text-muted-foreground">Upload photos to fill the grid.</p>
          </div>
        ) : (
          <div className="-m-1 grid max-h-80 grid-cols-4 gap-1.5 overflow-y-auto p-1" data-testid="image-grid-library">
            {assets.map((asset) => (
              <IconButtonTooltip key={asset.id} label={asset.name} delay={400}>
                <button
                  type="button"
                  draggable
                  aria-label={`Use ${asset.name}`}
                  data-testid="image-grid-library-item"
                  onDragStart={(event) => {
                    const image: GridImage = { url: asset.url, alt: asset.alt || asset.name, assetId: asset.id };
                    event.dataTransfer.setData(ASSET_DRAG_MIME, JSON.stringify(image));
                    event.dataTransfer.effectAllowed = "copy";
                  }}
                  onClick={() => onPick(asset)}
                  className={cn(
                    "relative aspect-square w-full overflow-hidden rounded-md border bg-muted outline-none transition-[opacity,box-shadow] hover:ring-2 hover:ring-primary/60 focus-visible:ring-2 focus-visible:ring-ring",
                    usedUrls.has(asset.url) && "opacity-45",
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- library images at any origin */}
                  <img src={asset.url} alt="" draggable={false} className="size-full object-cover" />
                </button>
              </IconButtonTooltip>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/*
  The largest preview that fits the working area: the surface is the grid
  plus a SURFACE_PADDING margin of section color on each side.
*/
const SURFACE_PADDING = 0.045;
function useFittedWidth({ aspect, maxWidth }: { aspect: number; maxWidth: number }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const element = stageRef.current;
    if (element === null) {
      return;
    }
    const observer = new ResizeObserver(() => {
      const styles = getComputedStyle(element);
      setBox({
        width: element.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight),
        height: element.clientHeight - parseFloat(styles.paddingTop) - parseFloat(styles.paddingBottom),
      });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const heightPerWidth = SURFACE_PADDING * 2 + (1 - SURFACE_PADDING * 2) / aspect;
  const width = box === null ? 480 : Math.max(240, Math.min(maxWidth, box.width, box.height / heightPerWidth));
  return { stageRef, width: Math.floor(width) };
}

function ArrangeButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <IconButtonTooltip label={label} delay={150}>
      <Button variant="outline" size="icon-sm" aria-label={label} onClick={onClick}>
        {children}
      </Button>
    </IconButtonTooltip>
  );
}

function ExportMenu({
  exportingTarget,
  onExport,
}: {
  exportingTarget: GridExportTarget | null;
  onExport: (target: GridExportTarget) => void;
}) {
  const isBusy = exportingTarget !== null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button className="w-full" disabled={isBusy} data-testid="image-grid-export" />}
      >
        {isBusy ? <Loader2 className="animate-spin" /> : null}
        {isBusy ? (exportingTarget === "image" ? "Saving image…" : "Adding to email…") : "Export"}
        {!isBusy && <ChevronDownIcon data-icon="inline-end" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" sideOffset={6} className="w-64">
        <DropdownMenuItem className="items-start py-2 [&_svg]:mt-0.5" onClick={() => onExport("blocks")}>
          <LayoutPanelTopIcon />
          <span className="flex flex-col gap-0.5">
            <span className="font-medium">Add to email</span>
            <span className="text-xs text-muted-foreground">Live photos you can still edit and link</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem className="items-start py-2 [&_svg]:mt-0.5" onClick={() => onExport("image")}>
          <ImageDownIcon />
          <span className="flex flex-col gap-0.5">
            <span className="font-medium">Save as image</span>
            <span className="text-xs text-muted-foreground">One PNG in your library, same on every screen</span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
