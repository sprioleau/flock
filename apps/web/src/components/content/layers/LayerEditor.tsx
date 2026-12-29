"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  AlignCenterHorizontalIcon,
  AlignCenterVerticalIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  GroupIcon,
  ImageIcon,
  Loader2,
  LockIcon,
  Redo2Icon,
  ShapesIcon,
  Trash2Icon,
  TriangleAlertIcon,
  TypeIcon,
  Undo2Icon,
  UngroupIcon,
  UnlockIcon,
} from "lucide-react";
import { LAYER_SHAPES, MAX_LAYERS } from "@flock/email-sdk";
import { InlineError, LoadingState } from "@/components/ui/async-state";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { toast } from "@/components/ui/toast";
import type { GraphicFontFace } from "@/lib/graphics/font-face";
import { requestBakedLayers, requestGraphicBrand, requestGraphicProduct, requestLayerFont } from "@/lib/graphics/graphics-client";
import { checkLayeredArt } from "@/lib/graphics/layers/checks";
import { describeLayeredArt, type ArtLayer, type LayeredArt, type LayerFont, type TextLayer } from "@/lib/graphics/layers/recipe";
import { LAYER_SHAPE_LABELS } from "@/lib/graphics/layers/shapes";
import { getFontKey } from "@/lib/graphics/layers/text";
import { cn } from "@/lib/utils";
import type { SavedGraphic } from "../GraphicEditor";
import { GraphicProductPicker } from "../GraphicProductPicker";
import { useGraphicHistory } from "../use-graphic-history";
import {
  canMoveLayers,
  centerLayers,
  createImageLayer,
  createShapeLayer,
  createStarterArt,
  createTextLayer,
  duplicateLayers,
  fitText,
  getGroupIds,
  groupLayers,
  moveLayers,
  updateLayers,
} from "./layer-edits";
import { AltTextField, LayerFields } from "./LayerFields";
import { LayerStage } from "./LayerStage";

/*
  The layer editor: stack shapes, photos and words, tilt them and save one
  picture. Email can't tilt or overlap live text, so this is where a tilted
  sign or a sticker comes from. The words stay words here, whenever the
  picture is reopened.

  Used on the Content Studio page and from an email's image block.
*/

export interface LayerEditorProps {
  sessionId: string;
  documentId?: string | null;
  /*
    Existing layers to edit. Null starts from the photo, or from a sign.
  */
  initialArt: LayeredArt | null;
  initialPhotoUrl?: string | null;
  initialPhotoAlt?: string;
  initialAlt?: string;
  saveLabel: string;
  onSaved: (graphic: SavedGraphic) => void;
  secondaryAction?: ReactNode;
}

interface LayerStart {
  art: LayeredArt;
  font: LayerFont;
  color: string;
}

const FALLBACK_BRAND = { font: { family: "Inter" }, color: "#1f1f1f", onColor: "#ffffff" };

function getReadableOn(color: string): string {
  const [red, green, blue] = [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16));
  return (red! * 299 + green! * 587 + blue! * 114) / 1000 > 150 ? "#1f1f1f" : "#ffffff";
}

export function LayerEditor(props: LayerEditorProps) {
  const { sessionId, documentId = null, initialArt, initialPhotoUrl = null, initialPhotoAlt } = props;
  const [start, setStart] = useState<LayerStart | null>(null);

  useEffect(() => {
    let isCancelled = false;
    void Promise.all([
      requestGraphicBrand({ sessionId, ...(documentId === null ? {} : { documentId }) }),
      initialArt !== null || initialPhotoUrl === null ? null : requestGraphicProduct(initialPhotoUrl),
    ]).then(([brand, photo]) => {
      if (isCancelled) {
        return;
      }
      if (photo !== null && !photo.isOk) {
        toast.error("We couldn't open that photo here", { description: "You can start from a sign, or add the photo again from your library." });
      }
      const font = brand?.font ?? FALLBACK_BRAND.font;
      const color = brand?.colors.brand ?? FALLBACK_BRAND.color;
      const starter = createStarterArt({
        photo: photo !== null && photo.isOk && initialPhotoUrl !== null ? { src: initialPhotoUrl, width: photo.product.width, height: photo.product.height, alt: initialPhotoAlt } : null,
        font,
        color,
        onColor: getReadableOn(color),
      });
      setStart({ art: initialArt ?? starter, font, color });
    });
    return () => {
      isCancelled = true;
    };
  }, [documentId, initialArt, initialPhotoAlt, initialPhotoUrl, sessionId]);

  return start === null ? <LoadingState label="Opening the layers…" className="flex-1 justify-center py-24" /> : <LoadedLayerEditor {...props} start={start} />;
}

function useLayerFonts(art: LayeredArt): { fonts: Map<string, GraphicFontFace>; missing: string[]; isLoading: boolean } {
  const [loaded, setLoaded] = useState<Map<string, GraphicFontFace | null>>(new Map());
  const wanted = useMemo(() => new Map(art.layers.flatMap((layer) => (layer.type === "text" ? [[getFontKey(layer), layer] as const] : []))), [art.layers]);
  const wantedKeys = [...wanted.keys()].join("\n");
  const wantedRef = useRef<Map<string, TextLayer>>(wanted);
  useEffect(() => {
    wantedRef.current = wanted;
  }, [wanted]);
  useEffect(() => {
    let isCancelled = false;
    for (const [key, layer] of wantedRef.current) {
      void requestLayerFont(layer).then((face) => {
        if (!isCancelled) {
          setLoaded((current) => (current.get(key) === face ? current : new Map(current).set(key, face)));
        }
      });
    }
    return () => {
      isCancelled = true;
    };
  }, [wantedKeys]);
  return useMemo(
    () => ({
      fonts: new Map([...loaded].flatMap(([key, face]) => (face === null ? [] : [[key, face] as const]))),
      missing: [...new Set([...wanted].flatMap(([key, layer]) => (loaded.get(key) === null ? [layer.font.family] : [])))],
      isLoading: [...wanted.keys()].some((key) => !loaded.has(key)),
    }),
    [loaded, wanted],
  );
}

function LoadedLayerEditor({ sessionId, start, initialAlt, saveLabel, onSaved, secondaryAction }: LayerEditorProps & { start: LayerStart }) {
  const history = useGraphicHistory(start.art);
  const { fonts, missing, isLoading } = useLayerFonts(history.value);
  const art = useMemo(() => fitText({ art: history.value, fonts }), [history.value, fonts]);
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  const [alt, setAlt] = useState<string | undefined>(() => (initialAlt === undefined || initialAlt === "" || initialAlt === describeLayeredArt(start.art) ? undefined : initialAlt));
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  /*
    Undo can take away a layer that is still picked.
  */
  const selectedIds = pickedIds.filter((id) => art.layers.some((layer) => layer.id === id));
  const selected = art.layers.filter((layer) => selectedIds.includes(layer.id));
  const isGrouped = selected.length > 1 && selected[0]!.group !== null && selected.every((layer) => layer.group === selected[0]!.group);
  const words = describeLayeredArt(art);
  const findings = checkLayeredArt({ art, fonts });
  const isFull = art.layers.length >= MAX_LAYERS;
  const hasEmptyText = art.layers.some((layer) => layer.type === "text" && layer.text.trim() === "");
  const isEmpty = !art.layers.some((layer) => !layer.isHidden);

  function change(update: (current: LayeredArt) => LayeredArt, key: string | null = null) {
    history.change((current) => update(fitText({ art: current, fonts })), key);
  }

  function add(layer: ArtLayer) {
    change((current) => ({ ...current, layers: [...current.layers, layer] }));
    setPickedIds([layer.id]);
  }

  async function addPhoto(url: string) {
    const result = await requestGraphicProduct(url);
    if (!result.isOk) {
      toast.error("Couldn't add that photo", { description: result.message });
      return;
    }
    add(createImageLayer({ art, src: url, natural: result.product }));
  }

  function remove() {
    change((current) => ({ ...current, layers: current.layers.filter((layer) => !selectedIds.includes(layer.id)) }));
    setPickedIds([]);
  }

  function duplicate() {
    const copied = duplicateLayers({ art, ids: selectedIds });
    if (copied.art.layers.length <= MAX_LAYERS) {
      change(() => copied.art);
      setPickedIds(copied.ids);
    }
  }

  function handleKeys(event: KeyboardEvent) {
    const hasCommand = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (hasCommand && key === "z") {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) {
        history.redo();
      } else {
        history.undo();
      }
      return;
    }
    const isTyping = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;
    if (isTyping || selectedIds.length === 0) {
      return;
    }
    if (hasCommand && key === "d") {
      event.preventDefault();
      duplicate();
    } else if (key === "backspace" || key === "delete") {
      event.preventDefault();
      event.stopPropagation();
      remove();
    } else if (key === "escape") {
      /*
        The first Escape lets go of the layer, the next one closes the
        dialog.
      */
      event.preventDefault();
      event.stopPropagation();
      setPickedIds([]);
    }
  }

  async function save() {
    setIsSaving(true);
    setSaveError(null);
    const result = await requestBakedLayers({ sessionId, art, ...(alt === undefined ? {} : { alt }) });
    setIsSaving(false);
    if (!result.isOk) {
      setSaveError(result.message);
      return;
    }
    onSaved({ url: result.url, alt: result.alt });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row" onKeyDown={handleKeys} data-testid="layer-editor">
      <section aria-label="Picture" className="flex min-w-0 shrink-0 flex-col bg-muted/40 lg:min-h-0 lg:flex-1 lg:shrink">
        <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-background px-4 py-2">
          <div className="flex items-center gap-1">
            <IconButtonTooltip label="Undo">
              <Button variant="ghost" size="icon-sm" aria-label="Undo" disabled={!history.canUndo} onClick={history.undo}>
                <Undo2Icon />
              </Button>
            </IconButtonTooltip>
            <IconButtonTooltip label="Redo">
              <Button variant="ghost" size="icon-sm" aria-label="Redo" disabled={!history.canRedo} onClick={history.redo}>
                <Redo2Icon />
              </Button>
            </IconButtonTooltip>
          </div>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Add a layer">
            <Button variant="outline" size="sm" disabled={isFull} onClick={() => add(createTextLayer({ art, font: start.font, fill: "#1f1f1f" }))}>
              <TypeIcon />
              Text
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="sm" disabled={isFull} />}>
                <ShapesIcon />
                Shape
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {LAYER_SHAPES.map((shape) => (
                  <DropdownMenuItem key={shape} onClick={() => add(createShapeLayer({ art, shape, fill: start.color }))}>
                    {LAYER_SHAPE_LABELS[shape]}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {isFull ? null : (
              <GraphicProductPicker sessionId={sessionId} onPick={(url) => void addPhoto(url)}>
                <ImageIcon />
                Photo
              </GraphicProductPicker>
            )}
          </div>
        </div>

        <LayerStage
          art={art}
          fonts={fonts}
          selectedIds={selectedIds}
          onSelect={setPickedIds}
          onChange={(next, key) => change(() => next, key)}
          onSettle={history.settle}
          onEditText={() => requestAnimationFrame(() => textRef.current?.select())}
        />

        <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-t bg-background px-4 py-2 text-sm" aria-live="polite" data-testid="layer-checks">
          {missing.length > 0 ? (
            <span className="flex items-center gap-1.5">
              <TriangleAlertIcon className="size-4 text-warning" aria-hidden />
              We couldn&rsquo;t load {missing.join(" or ")}. Pick another font.
            </span>
          ) : findings.length > 0 ? (
            findings.map((finding) => (
              <button
                key={`${finding.layerId}-${finding.message}`}
                type="button"
                onClick={() => setPickedIds([finding.layerId])}
                className="flex min-h-8 items-center gap-1.5 rounded-lg border bg-card px-2.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              >
                <TriangleAlertIcon className="size-4 shrink-0 text-warning" aria-hidden />
                {finding.message}
              </button>
            ))
          ) : (
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <CheckIcon className="size-4 text-success" aria-hidden />
              {selected.length === 0 ? "Click a layer to change it. Double-click words to type." : "Drag to move, pull a corner to resize and turn the round handle to tilt."}
            </span>
          )}
        </div>
      </section>

      <aside aria-label="Layer settings" className="flex min-h-0 shrink-0 flex-col border-t bg-background lg:w-88 lg:border-t-0 lg:border-l" onBlur={history.settle}>
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
          <section aria-label="Layers" className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Layers</h3>
            {art.layers.length === 0 ? (
              <p className="text-sm text-muted-foreground">Add words, a shape or a photo to begin.</p>
            ) : (
              <ul className="flex max-h-56 flex-col gap-0.5 overflow-y-auto rounded-lg border p-1" data-testid="layer-list">
                {[...art.layers].reverse().map((layer) => (
                  <LayerRow
                    key={layer.id}
                    layer={layer}
                    isSelected={selectedIds.includes(layer.id)}
                    onSelect={(isAdding) => setPickedIds(isAdding ? (selectedIds.includes(layer.id) ? selectedIds.filter((id) => id !== layer.id) : [...selectedIds, layer.id]) : [layer.id])}
                    onChange={(patch) => change((current) => updateLayers({ art: current, ids: [layer.id], update: (item) => ({ ...item, ...patch }) }))}
                  />
                ))}
              </ul>
            )}
          </section>

          {selected.length === 0 ? null : (
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Arrange">
              <ArrangeButton label="Bring forward" isDisabled={!canMoveLayers({ art, ids: selectedIds, by: 1 })} onClick={() => change((current) => moveLayers({ art: current, ids: selectedIds, by: 1 }))}>
                <ArrowUpIcon />
              </ArrangeButton>
              <ArrangeButton label="Send backward" isDisabled={!canMoveLayers({ art, ids: selectedIds, by: -1 })} onClick={() => change((current) => moveLayers({ art: current, ids: selectedIds, by: -1 }))}>
                <ArrowDownIcon />
              </ArrangeButton>
              <ArrangeButton label="Center left to right" onClick={() => change((current) => centerLayers({ art: current, ids: selectedIds, axis: "x" }))}>
                <AlignCenterVerticalIcon />
              </ArrangeButton>
              <ArrangeButton label="Center top to bottom" onClick={() => change((current) => centerLayers({ art: current, ids: selectedIds, axis: "y" }))}>
                <AlignCenterHorizontalIcon />
              </ArrangeButton>
              {isGrouped ? (
                <ArrangeButton label="Ungroup" onClick={() => change((current) => updateLayers({ art: current, ids: selectedIds, update: (layer) => ({ ...layer, group: null }) }))}>
                  <UngroupIcon />
                </ArrangeButton>
              ) : selected.length > 1 ? (
                <ArrangeButton label="Group" onClick={() => change((current) => groupLayers({ art: current, ids: selectedIds }))}>
                  <GroupIcon />
                </ArrangeButton>
              ) : selected[0]!.group !== null ? (
                <ArrangeButton label="Select the whole group" onClick={() => setPickedIds(getGroupIds({ art, id: selected[0]!.id }))}>
                  <GroupIcon />
                </ArrangeButton>
              ) : null}
              <ArrangeButton label="Duplicate" isDisabled={art.layers.length + selected.length > MAX_LAYERS} onClick={duplicate}>
                <CopyIcon />
              </ArrangeButton>
              <ArrangeButton label="Delete" onClick={remove}>
                <Trash2Icon />
              </ArrangeButton>
            </div>
          )}

          <LayerFields art={art} selectedIds={selectedIds} brandFont={start.font} textRef={textRef} onChange={change} />
          {selected.length === 0 ? <AltTextField value={alt} words={words} onChange={setAlt} /> : null}
        </div>

        <div className="flex shrink-0 flex-col gap-2 border-t p-4">
          {saveError !== null ? <InlineError>{saveError}</InlineError> : null}
          <div className="flex items-center justify-end gap-2">
            {secondaryAction}
            <Button disabled={isSaving || isLoading || isEmpty || hasEmptyText || missing.length > 0} onClick={() => void save()} data-testid="layers-save">
              {isSaving ? <Loader2 className="animate-spin" /> : null}
              {isSaving ? "Saving…" : saveLabel}
            </Button>
          </div>
        </div>
      </aside>
    </div>
  );
}

function ArrangeButton({ label, isDisabled = false, onClick, children }: { label: string; isDisabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <IconButtonTooltip label={label}>
      <Button variant="outline" size="icon-sm" aria-label={label} disabled={isDisabled} onClick={onClick}>
        {children}
      </Button>
    </IconButtonTooltip>
  );
}

const LAYER_ICONS = { text: TypeIcon, shape: ShapesIcon, image: ImageIcon };

function LayerRow({
  layer,
  isSelected,
  onSelect,
  onChange,
}: {
  layer: ArtLayer;
  isSelected: boolean;
  onSelect: (isAdding: boolean) => void;
  onChange: (patch: Partial<Pick<ArtLayer, "isHidden" | "isLocked">>) => void;
}) {
  const Icon = LAYER_ICONS[layer.type];
  const label = layer.type === "text" ? layer.text.replace(/\s+/g, " ").trim() || layer.name : layer.name;
  return (
    <li className={cn("flex items-center rounded-md", isSelected ? "bg-accent text-accent-foreground" : "hover:bg-muted")}>
      <button
        type="button"
        aria-pressed={isSelected}
        onClick={(event) => onSelect(event.shiftKey || event.metaKey || event.ctrlKey)}
        className={cn("flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring", layer.isHidden && "opacity-50")}
      >
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">{label}</span>
      </button>
      <Button variant="ghost" size="icon-xs" aria-label={`${layer.isLocked ? "Unlock" : "Lock"} ${label}`} title={layer.isLocked ? "Unlock" : "Lock"} className={cn(!layer.isLocked && "text-muted-foreground/50")} onClick={() => onChange({ isLocked: !layer.isLocked })}>
        {layer.isLocked ? <LockIcon /> : <UnlockIcon />}
      </Button>
      <Button variant="ghost" size="icon-xs" aria-label={`${layer.isHidden ? "Show" : "Hide"} ${label}`} title={layer.isHidden ? "Show" : "Hide"} className={cn("mr-1", !layer.isHidden && "text-muted-foreground/50")} onClick={() => onChange({ isHidden: !layer.isHidden })}>
        {layer.isHidden ? <EyeOffIcon /> : <EyeIcon />}
      </Button>
    </li>
  );
}
