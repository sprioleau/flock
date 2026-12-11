"use client";

import { api } from "@convex/_generated/api";
import {
  COMPOSE_LOGO_OFFSET,
  COMPOSE_LOGO_PORT_ID,
  COMPOSE_LOGO_SIZE,
  COMPOSE_ANCHORS,
  COMPOSE_LINE_HEIGHT,
  COMPOSE_OVERLAY_COLORS,
  COMPOSE_OVERLAY_STRENGTH,
  COMPOSE_OVERLAYS,
  COMPOSE_TEXT_SIZE,
  COMPOSE_TEXT_WIDTH,
  layoutComposeText,
  resolveTextAnchor,
  TEXT_ALIGNS,
  TEXT_FONTS,
  getEdgeItems,
  getIncomingEdges,
  placeComposeLogo,
  TEXT_COLORS,
  trimComposeText,
  type ComposeNodeData,
  type FlowGraph,
  type FlowNode,
} from "@flock/flows";
import { useQuery } from "convex/react";
import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  BoldIcon,
  LoaderCircleIcon,
  Maximize2Icon,
} from "lucide-react";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { moveFocalCell } from "@/components/studio/property-panel/image-focal-point";
import { cn } from "@/lib/utils";
import { COMPOSE_PREVIEW_FONTS } from "./compose-fonts";
import { useFlowEditor } from "./flow-editor-context";

/*
  Compose's live preview and its placement editor. The preview draws the
  picture, logo and headline in the browser with the same math the server
  uses (compose-layout.ts in @flock/flows), so it moves the moment a slider
  does and costs nothing. Apply saves the settings and runs the node, which
  bakes the image on the server and adds it to the image library.

  The editor is one self-contained piece (ComposePlacementEditor) so it can
  move into a full-page Content Studio later; the dialog is only its
  current home.
*/

/*
  Every Compose setting except its wire switches.
*/
export type ComposeSettingsValue = Omit<ComposeNodeData, "wires">;

export function pickComposeSettings(data: ComposeNodeData): ComposeSettingsValue {
  return Object.fromEntries(Object.entries(data).filter(([key]) => key !== "wires")) as ComposeSettingsValue;
}

/*
  Values a slider is being dragged through, by node, before they are
  saved on release. The card and the side panel both read it, so either
  slider moves both previews.
*/
const liveSettings = new Map<string, ComposeSettingsValue>();
const listeners = new Set<() => void>();

export function setLiveComposeSettings(nodeId: string, patch: ComposeSettingsValue | null) {
  if (patch === null) {
    liveSettings.delete(nodeId);
  } else {
    liveSettings.set(nodeId, { ...liveSettings.get(nodeId), ...patch });
  }
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLiveComposeSettings(nodeId: string): ComposeSettingsValue | undefined {
  return useSyncExternalStore(
    subscribe,
    () => liveSettings.get(nodeId),
    () => undefined,
  );
}

/*
  What the first run of this Compose would receive: the picture, the logo
  (a wired Logo image, else the Brand's logo) and the headline.
*/
export function getComposeSources({ graph, nodeId }: { graph: FlowGraph; nodeId: string }): {
  imageUrl: string | null;
  wiredLogoUrl: string | null;
  hasBrand: boolean;
  text: string;
} {
  let imageUrl: string | null = null;
  let wiredLogoUrl: string | null = null;
  let hasBrand = false;
  const texts: string[] = [];
  for (const edge of getIncomingEdges({ graph, nodeId })) {
    if (edge.portType === "brand") {
      hasBrand = true;
      continue;
    }
    const first = getEdgeItems({ graph, edge })?.[0]?.value;
    if (first === undefined) {
      continue;
    }
    if (edge.portType === "text") {
      texts.push(first);
    } else if (edge.targetHandle === COMPOSE_LOGO_PORT_ID) {
      wiredLogoUrl ??= first;
    } else {
      imageUrl ??= first;
    }
  }
  return { imageUrl, wiredLogoUrl, hasBrand, text: texts.join(" ").trim() };
}

function useComposeInputs(node: FlowNode) {
  const { graph, sessionId } = useFlowEditor();
  const sources = getComposeSources({ graph, nodeId: node.id });
  const brandKit = useQuery(
    api.brandKits.getActiveBrandKit,
    sources.hasBrand && sessionId !== null ? { sessionId } : "skip",
  );
  const logoUrl = sources.wiredLogoUrl ?? (sources.hasBrand ? (brandKit?.logoUrl ?? null) : null);
  return { ...sources, logoUrl, brandColors: brandKit?.colors ?? [] };
}

type NaturalSize = { width: number; height: number };

/*
  The picture with the logo and headline drawn over it. Positions are
  worked out on the image's real size, then laid out as percentages so the
  preview is right at any width.
*/
function ComposeCanvas({
  imageUrl,
  logoUrl,
  text,
  settings,
  brandColors,
  className,
  maxHeight,
}: {
  imageUrl: string;
  logoUrl: string | null;
  text: string;
  settings: ComposeSettingsValue;
  brandColors: { hex: string; category?: string }[];
  className?: string;
  /*
    A CSS length the preview may not grow past; its width shrinks to keep
    the picture's shape.
  */
  maxHeight?: string;
}) {
  const [imageSize, setImageSize] = useState<NaturalSize | null>(null);
  const [logoSize, setLogoSize] = useState<NaturalSize | null>(null);
  const corner = settings.logoCorner ?? "top-left";
  const place =
    imageSize !== null && logoSize !== null && corner !== "none"
      ? placeComposeLogo({
          canvas: imageSize,
          logo: logoSize,
          corner,
          size: settings.logoSize,
          offsetX: settings.logoOffsetX,
          offsetY: settings.logoOffsetY,
        })
      : null;
  const headline = trimComposeText(text);
  const layout = imageSize === null ? null : layoutComposeText({ canvas: imageSize, data: settings, brandColors });
  const percentOfWidth = (value: number) => (imageSize === null ? 0 : (value / imageSize.width) * 100);
  const percentOfHeight = (value: number) => (imageSize === null ? 0 : (value / imageSize.height) * 100);
  return (
    <div
      className={cn("relative w-full overflow-hidden rounded-md bg-muted @container", className)}
      style={
        imageSize === null
          ? undefined
          : {
              aspectRatio: `${imageSize.width} / ${imageSize.height}`,
              ...(maxHeight === undefined
                ? {}
                : { width: `min(100%, calc(${maxHeight} * ${imageSize.width / imageSize.height}))` }),
            }
      }
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- remote user images at their natural size */}
      <img
        src={imageUrl}
        alt="Compose preview"
        className="block h-full w-full object-contain"
        draggable={false}
        onLoad={(event) =>
          setImageSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })
        }
      />
      {headline.length > 0 && layout !== null && (
        <>
          {layout.overlay !== null && (
            <div className="pointer-events-none absolute inset-0" style={{ background: layout.overlay }} />
          )}
          <div
            className="pointer-events-none absolute inset-0 flex flex-col"
            style={{
              justifyContent: layout.row === "top" ? "flex-start" : layout.row === "bottom" ? "flex-end" : "center",
              alignItems: layout.column === "left" ? "flex-start" : layout.column === "right" ? "flex-end" : "center",
              padding: `${percentOfWidth(layout.paddingY)}cqw ${percentOfWidth(layout.paddingX)}cqw`,
            }}
          >
            <span
              className="block shrink-0 break-words"
              data-testid="compose-preview-headline"
              style={{
                width: `${percentOfWidth(layout.boxWidth)}cqw`,
                textAlign: layout.align,
                color: layout.color,
                fontSize: `${percentOfWidth(layout.fontSize)}cqw`,
                lineHeight: layout.lineHeight,
                fontWeight: layout.weight,
                fontFamily: COMPOSE_PREVIEW_FONTS[layout.font],
                // The server renderer (next/og) sets type without kerning, so the
                // preview does too: otherwise lines can wrap at different words.
                fontKerning: "none",
              }}
            >
              {headline}
            </span>
          </div>
        </>
      )}
      {logoUrl !== null && corner !== "none" && (
        /* eslint-disable-next-line @next/next/no-img-element -- remote logo drawn over the preview */
        <img
          src={logoUrl}
          alt="Logo"
          draggable={false}
          className={cn("pointer-events-none absolute object-contain", place === null && "invisible")}
          onLoad={(event) =>
            setLogoSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })
          }
          style={
            place === null
              ? { left: 0, top: 0, width: 1, height: 1 }
              : {
                  left: `${percentOfWidth(place.left)}%`,
                  top: `${percentOfHeight(place.top)}%`,
                  width: `${percentOfWidth(place.width)}%`,
                  height: `${percentOfHeight(place.height)}%`,
                }
          }
        />
      )}
    </div>
  );
}

/*
  The small live preview on the Compose card and in its side panel.
  Clicking it opens the larger placement editor.
*/
export function ComposeLivePreview({ node }: { node: FlowNode }) {
  const inputs = useComposeInputs(node);
  const live = useLiveComposeSettings(node.id);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  if (node.kind !== "compose" || inputs.imageUrl === null) {
    return null;
  }
  const settings: ComposeSettingsValue = { ...node.data, ...live };
  return (
    <>
      <button
        type="button"
        className="nodrag group/preview relative block w-full cursor-zoom-in rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        aria-label="Open the larger placement editor"
        data-testid={`compose-preview-${node.id}`}
        onClick={() => setIsEditorOpen(true)}
      >
        <ComposeCanvas
          imageUrl={inputs.imageUrl}
          logoUrl={inputs.logoUrl}
          text={inputs.text}
          settings={settings}
          brandColors={inputs.brandColors}
        />
        <span className="pointer-events-none absolute top-1.5 right-1.5 flex items-center gap-1 rounded-md bg-background/85 px-1.5 py-0.5 text-[10px] font-medium text-foreground opacity-0 shadow-sm transition-opacity group-hover/preview:opacity-100 group-focus-visible/preview:opacity-100">
          <Maximize2Icon className="size-3" aria-hidden />
          Edit larger
        </span>
      </button>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground">Live preview</p>
        <ApplyButton node={node} />
      </div>
      {isEditorOpen && (
        <ComposeEditorDialog node={node} settings={settings} onClose={() => setIsEditorOpen(false)} />
      )}
    </>
  );
}

/*
  Makes the final image from the saved settings and adds it to the image
  library: the same as the node's Run, named for what it does here.
*/
function ApplyButton({ node }: { node: FlowNode }) {
  const { runNode } = useFlowEditor();
  const [isApplying, setIsApplying] = useState(false);
  return (
    <Button
      size="xs"
      variant="secondary"
      className="nodrag"
      disabled={isApplying}
      onClick={async () => {
        setIsApplying(true);
        await runNode(node.id);
        setIsApplying(false);
      }}
    >
      {isApplying && <LoaderCircleIcon className="animate-spin" aria-hidden />}
      Apply and add to library
    </Button>
  );
}

export const ANCHOR_LABELS: Record<(typeof COMPOSE_ANCHORS)[number], string> = {
  "top-left": "Top left",
  "top-center": "Top center",
  "top-right": "Top right",
  "middle-left": "Middle left",
  center: "Center",
  "middle-right": "Middle right",
  "bottom-left": "Bottom left",
  "bottom-center": "Bottom center",
  "bottom-right": "Bottom right",
};
const TEXT_COLOR_LABELS: Record<(typeof TEXT_COLORS)[number], string> = {
  white: "White",
  black: "Black",
  brand: "Brand color",
};
const FONT_LABELS: Record<(typeof TEXT_FONTS)[number], string> = {
  sans: "Sans",
  serif: "Serif",
  display: "Display",
};
const OVERLAY_LABELS: Record<(typeof COMPOSE_OVERLAYS)[number], string> = {
  gradient: "Gradient",
  tint: "Tint",
  none: "None",
};
const OVERLAY_COLOR_LABELS: Record<(typeof COMPOSE_OVERLAY_COLORS)[number], string> = {
  auto: "Auto",
  black: "Black",
  white: "White",
  brand: "Brand color",
};
const ALIGN_ICONS = { left: AlignLeftIcon, center: AlignCenterIcon, right: AlignRightIcon } as const;

/*
  Nine dots for the nine places a logo or headline can sit, like the crop
  position grid in the email editor. One radio group with a single tab
  stop; the arrow keys move and choose.
*/
function AnchorGrid({
  label,
  value,
  onChange,
}: {
  label: string;
  value: (typeof COMPOSE_ANCHORS)[number] | null;
  onChange: (value: (typeof COMPOSE_ANCHORS)[number]) => void;
}) {
  const selectedIndex = value === null ? -1 : COMPOSE_ANCHORS.indexOf(value);
  const focusIndex = selectedIndex === -1 ? 4 : selectedIndex;
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="grid size-24 shrink-0 grid-cols-3 grid-rows-3 rounded-md border bg-muted/60"
      data-testid={`anchor-grid-${label.toLowerCase().replace(/\s+/g, "-")}`}
    >
      {COMPOSE_ANCHORS.map((anchor, index) => {
        const isChosen = index === selectedIndex;
        return (
          <button
            key={anchor}
            type="button"
            role="radio"
            aria-checked={isChosen}
            aria-label={ANCHOR_LABELS[anchor]}
            title={ANCHOR_LABELS[anchor]}
            tabIndex={index === focusIndex ? 0 : -1}
            onClick={() => onChange(anchor)}
            onKeyDown={(event) => {
              const next = moveFocalCell(index, event.key);
              if (next === null) {
                return;
              }
              event.preventDefault();
              const nextAnchor = COMPOSE_ANCHORS[next];
              if (nextAnchor !== undefined) {
                (event.currentTarget.parentElement?.children[next] as HTMLButtonElement | undefined)?.focus();
                onChange(nextAnchor);
              }
            }}
            className="group flex items-center justify-center rounded-sm outline-none hover:bg-background/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <span
              aria-hidden
              className={cn(
                "block rounded-full transition-all",
                isChosen ? "size-3 bg-primary" : "size-1.5 bg-muted-foreground/50 group-hover:bg-foreground/70",
              )}
            />
          </button>
        );
      })}
    </div>
  );
}

function EditorSelect<Value extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: Value;
  options: { value: Value; label: string }[];
  onChange: (value: Value) => void;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
      {label}
      <Select
        items={options}
        value={value}
        onValueChange={(next) => {
          if (typeof next === "string") {
            onChange(next as Value);
          }
        }}
      >
        <SelectTrigger className="w-full" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}

function EditorSlider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = "%",
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
      <div className="flex items-center justify-between">
        <span>{label}</span>
        <span className="tabular-nums text-foreground">
          {value}
          {unit}
        </span>
      </div>
      <Slider
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onValueChange={(next) => onChange(Array.isArray(next) ? (next[0] ?? value) : next)}
      />
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <p className="text-xs font-semibold tracking-wide text-foreground uppercase">{children}</p>;
}

/*
  The large preview with every logo, headline and overlay control beside
  it. It edits a draft: nothing is saved until Apply, which the caller
  handles. Standalone so a full-page Content Studio can host it later.
*/
export function ComposePlacementEditor({
  imageUrl,
  logoUrl,
  text,
  brandColors,
  draft,
  onDraftChange,
}: {
  imageUrl: string;
  logoUrl: string | null;
  text: string;
  brandColors: { hex: string; category?: string }[];
  draft: ComposeSettingsValue;
  onDraftChange: (patch: ComposeSettingsValue) => void;
}) {
  const logoCorner = draft.logoCorner ?? "top-left";
  const hasLogo = logoCorner !== "none";
  const textAnchor = resolveTextAnchor(draft);
  const layout = layoutComposeText({ canvas: { width: 1000, height: 1000 }, data: draft, brandColors });
  const overlay = draft.overlay ?? (layout.row === "middle" ? "tint" : "gradient");
  return (
    <div className="grid min-h-0 gap-5 md:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="flex min-h-0 items-center justify-center rounded-lg bg-muted/50 p-3">
        <ComposeCanvas
          imageUrl={imageUrl}
          logoUrl={logoUrl}
          text={text}
          settings={draft}
          brandColors={brandColors}
          maxHeight="min(64vh, 40rem)"
        />
      </div>
      <div className="flex max-h-[min(64vh,40rem)] flex-col gap-4 overflow-y-auto pr-1">
        <SectionTitle>Headline</SectionTitle>
        {text.length === 0 && <p className="text-xs text-muted-foreground">Wire text into Headline to add a line of copy.</p>}
        <div className="flex items-start gap-3">
          <AnchorGrid label="Headline position" value={textAnchor} onChange={(textAnchor) => onDraftChange({ textAnchor })} />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">Align</span>
            <ToggleGroup
              aria-label="Text alignment"
              variant="outline"
              size="sm"
              spacing={0}
              value={[layout.align]}
              onValueChange={(next) => {
                const align = next[0];
                if (align === "left" || align === "center" || align === "right") {
                  onDraftChange({ textAlign: align });
                }
              }}
            >
              {TEXT_ALIGNS.map((align) => {
                const Icon = ALIGN_ICONS[align];
                return (
                  <ToggleGroupItem key={align} value={align} aria-label={`Align ${align}`}>
                    <Icon />
                  </ToggleGroupItem>
                );
              })}
            </ToggleGroup>
            <ToggleGroup
              aria-label="Bold"
              variant="outline"
              size="sm"
              value={draft.textWeight === "bold" ? ["bold"] : []}
              onValueChange={(next) => onDraftChange({ textWeight: next.includes("bold") ? "bold" : "regular" })}
            >
              <ToggleGroupItem value="bold" aria-label="Bold">
                <BoldIcon />
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        </div>
        <EditorSelect
          label="Font"
          value={draft.textFont ?? "sans"}
          options={TEXT_FONTS.map((value) => ({ value, label: FONT_LABELS[value] }))}
          onChange={(textFont) => onDraftChange({ textFont })}
        />
        <EditorSelect
          label="Color"
          value={draft.textColor ?? "white"}
          options={TEXT_COLORS.map((value) => ({ value, label: TEXT_COLOR_LABELS[value] }))}
          onChange={(textColor) => onDraftChange({ textColor })}
        />
        <EditorSlider
          label="Size"
          min={COMPOSE_TEXT_SIZE.min}
          max={COMPOSE_TEXT_SIZE.max}
          step={0.5}
          value={draft.textSize ?? COMPOSE_TEXT_SIZE.default}
          onChange={(textSize) => onDraftChange({ textSize })}
        />
        <EditorSlider
          label="Width"
          min={COMPOSE_TEXT_WIDTH.min}
          max={COMPOSE_TEXT_WIDTH.max}
          value={draft.textWidth ?? COMPOSE_TEXT_WIDTH.default}
          onChange={(textWidth) => onDraftChange({ textWidth })}
        />
        <EditorSlider
          label="Line height"
          unit="×"
          min={COMPOSE_LINE_HEIGHT.min}
          max={COMPOSE_LINE_HEIGHT.max}
          step={0.05}
          value={draft.lineHeight ?? COMPOSE_LINE_HEIGHT.default}
          onChange={(lineHeight) => onDraftChange({ lineHeight: Math.round(lineHeight * 100) / 100 })}
        />
        <EditorSlider
          label="Inset X"
          min={COMPOSE_LOGO_OFFSET.min}
          max={COMPOSE_LOGO_OFFSET.max}
          value={draft.textOffsetX ?? COMPOSE_LOGO_OFFSET.default}
          onChange={(textOffsetX) => onDraftChange({ textOffsetX })}
        />
        <EditorSlider
          label="Inset Y"
          min={COMPOSE_LOGO_OFFSET.min}
          max={COMPOSE_LOGO_OFFSET.max}
          value={draft.textOffsetY ?? COMPOSE_LOGO_OFFSET.default}
          onChange={(textOffsetY) => onDraftChange({ textOffsetY })}
        />

        <SectionTitle>Overlay</SectionTitle>
        <EditorSelect
          label="Style"
          value={overlay}
          options={COMPOSE_OVERLAYS.map((value) => ({ value, label: OVERLAY_LABELS[value] }))}
          onChange={(nextOverlay) => onDraftChange({ overlay: nextOverlay })}
        />
        {overlay !== "none" && (
          <>
            <EditorSelect
              label="Overlay color"
              value={draft.overlayColor ?? "auto"}
              options={COMPOSE_OVERLAY_COLORS.map((value) => ({ value, label: OVERLAY_COLOR_LABELS[value] }))}
              onChange={(overlayColor) => onDraftChange({ overlayColor })}
            />
            <EditorSlider
              label="Strength"
              min={COMPOSE_OVERLAY_STRENGTH.min}
              max={COMPOSE_OVERLAY_STRENGTH.max}
              value={draft.overlayStrength ?? (overlay === "tint" ? 35 : COMPOSE_OVERLAY_STRENGTH.default)}
              onChange={(overlayStrength) => onDraftChange({ overlayStrength })}
            />
          </>
        )}

        <SectionTitle>Logo</SectionTitle>
        {logoUrl === null && (
          <p className="text-xs text-muted-foreground">Wire a logo image or a Brand into this node to place a logo.</p>
        )}
        <div className="flex items-start gap-3">
          <AnchorGrid
            label="Logo position"
            value={hasLogo ? logoCorner : null}
            onChange={(anchor) => onDraftChange({ logoCorner: anchor })}
          />
          <ToggleGroup
            aria-label="Show logo"
            variant="outline"
            size="sm"
            value={hasLogo ? [] : ["none"]}
            onValueChange={(next) => onDraftChange({ logoCorner: next.includes("none") ? "none" : "top-left" })}
          >
            <ToggleGroupItem value="none">No logo</ToggleGroupItem>
          </ToggleGroup>
        </div>
        {hasLogo && (
          <>
            <EditorSlider
              label="Logo size"
              min={COMPOSE_LOGO_SIZE.min}
              max={COMPOSE_LOGO_SIZE.max}
              value={draft.logoSize ?? COMPOSE_LOGO_SIZE.default}
              onChange={(logoSize) => onDraftChange({ logoSize })}
            />
            <EditorSlider
              label="Logo inset X"
              min={COMPOSE_LOGO_OFFSET.min}
              max={COMPOSE_LOGO_OFFSET.max}
              value={draft.logoOffsetX ?? COMPOSE_LOGO_OFFSET.default}
              onChange={(logoOffsetX) => onDraftChange({ logoOffsetX })}
            />
            <EditorSlider
              label="Logo inset Y"
              min={COMPOSE_LOGO_OFFSET.min}
              max={COMPOSE_LOGO_OFFSET.max}
              value={draft.logoOffsetY ?? COMPOSE_LOGO_OFFSET.default}
              onChange={(logoOffsetY) => onDraftChange({ logoOffsetY })}
            />
          </>
        )}
      </div>
    </div>
  );
}

/*
  The placement editor in a dialog. Cancel drops the draft; Apply saves the
  settings on the node, then runs it so the baked image lands in the image
  library and flows on to the next step.
*/
function ComposeEditorDialog({
  node,
  settings,
  onClose,
}: {
  node: FlowNode;
  settings: ComposeSettingsValue;
  onClose: () => void;
}) {
  const inputs = useComposeInputs(node);
  const { updateNodeData, runNode } = useFlowEditor();
  const [draft, setDraft] = useState<ComposeSettingsValue>(() => pickComposeSettings(settings));
  const [isApplying, setIsApplying] = useState(false);
  async function apply() {
    setIsApplying(true);
    const patch = Object.fromEntries(Object.entries(draft).filter(([, value]) => value !== undefined));
    const isSaved = await updateNodeData({ nodeId: node.id, patch });
    if (isSaved) {
      onClose();
      await runNode(node.id);
    }
    setIsApplying(false);
  }
  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen && !isApplying) {
          onClose();
        }
      }}
    >
      <DialogContent size="workspace" className="grid-rows-[auto_minmax(0,1fr)_auto]" data-testid="compose-editor">
        <DialogHeader>
          <DialogTitle>Place the logo and headline</DialogTitle>
          <DialogDescription>Changes show instantly. Apply makes the final image and adds it to your image library.</DialogDescription>
        </DialogHeader>
        {inputs.imageUrl === null ? (
          <p className="text-sm text-muted-foreground">Wire an image into this node first.</p>
        ) : (
          <ComposePlacementEditor
            imageUrl={inputs.imageUrl}
            logoUrl={inputs.logoUrl}
            text={inputs.text}
            brandColors={inputs.brandColors}
            draft={draft}
            onDraftChange={(patch) => setDraft((current) => ({ ...current, ...patch }))}
          />
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={isApplying}>
            Cancel
          </Button>
          <Button onClick={() => void apply()} disabled={isApplying || inputs.imageUrl === null}>
            {isApplying && <LoaderCircleIcon className="animate-spin" aria-hidden />}
            Apply and add to library
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
