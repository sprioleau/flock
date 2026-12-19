"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { CheckIcon, HighlighterIcon, ImagePlusIcon, Loader2, MoveIcon, Redo2Icon, RotateCcwIcon, TriangleAlertIcon, Undo2Icon, XIcon } from "lucide-react";
import {
  GRAPHIC_GROUND_IDS,
  GRAPHIC_LAYOUT_IDS,
  GRAPHIC_LOGO_TONES,
  GRAPHIC_SIZE_IDS,
  MAX_GRAPHIC_HEADLINE_LENGTH,
  MAX_GRAPHIC_LABEL_LENGTH,
  MAX_GRAPHIC_SUB_LENGTH,
  type GraphicLogoTone,
  type GraphicPatch,
  type GraphicSizeId,
} from "@flock/email-sdk";
import { InlineError, LoadingState } from "@/components/ui/async-state";
import { Button } from "@/components/ui/button";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { checkGraphic } from "@/lib/graphics/checks";
import { requestBakedGraphic, requestGraphicBrand, requestGraphicFonts, requestGraphicProduct } from "@/lib/graphics/graphics-client";
import { computeGraphicLayout, type GraphicFonts, type GraphicProduct } from "@/lib/graphics/layout";
import {
  applyGraphicPatch,
  createGraphicRecipe,
  describeGraphic,
  GRAPHIC_GROUND_LABELS,
  GRAPHIC_LAYOUT_LABELS,
  GRAPHIC_SIZES,
  type GraphicRecipe,
} from "@/lib/graphics/recipe";
import { PLACEHOLDER_PRODUCT } from "@/lib/graphics/placeholder-product";
import { cn } from "@/lib/utils";
import { GraphicPreview } from "./GraphicPreview";
import { GraphicProductPicker } from "./GraphicProductPicker";
import { toggleAccent } from "./toggle-accent";
import { useGraphicHistory } from "./use-graphic-history";

/*
  The graphics editor: pick a layout, write the words, drop in the real
  product and save. Every control edits the recipe, the picture is redrawn
  from it and the checks read the same measurements, so nothing on screen
  differs from the file that lands in the library.

  Used on the Content Studio page and from an email's image block.
*/

const LOGO_TONE_LABELS: Record<GraphicLogoTone, string> = {
  auto: "Easy to read",
  original: "Original",
  white: "White",
  dark: "Dark",
};

export interface SavedGraphic {
  url: string;
  alt: string;
}

export interface GraphicEditorProps {
  sessionId: string;
  documentId?: string | null;
  /*
    An existing graphic to edit. Null starts a new one.
  */
  initialRecipe: GraphicRecipe | null;
  initialProductUrl?: string | null;
  initialSize?: GraphicSizeId;
  saveLabel: string;
  onSaved: (graphic: SavedGraphic) => void;
  /*
    Extra controls beside Save, such as Cancel in a dialog.
  */
  secondaryAction?: ReactNode;
}

/*
  Loads the brand first, so the editor always opens on a finished picture.
*/
export function GraphicEditor(props: GraphicEditorProps) {
  const { sessionId, documentId = null, initialRecipe, initialProductUrl = null, initialSize } = props;
  const [startRecipe, setStartRecipe] = useState<GraphicRecipe | null>(initialRecipe);
  const [hasFailed, setHasFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (initialRecipe !== null) {
      return;
    }
    let isCancelled = false;
    void requestGraphicBrand({ sessionId, ...(documentId === null ? {} : { documentId }) }).then((brand) => {
      if (isCancelled) {
        return;
      }
      if (brand === null) {
        setHasFailed(true);
        return;
      }
      setStartRecipe(
        createGraphicRecipe({
          brand,
          patch: {
            ...(initialProductUrl === null ? {} : { productUrl: initialProductUrl }),
            ...(initialSize === undefined ? {} : { size: initialSize }),
          },
        }),
      );
    });
    return () => {
      isCancelled = true;
    };
  }, [attempt, documentId, initialProductUrl, initialRecipe, initialSize, sessionId]);

  if (hasFailed) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10">
        <InlineError>We couldn&rsquo;t load your brand.</InlineError>
        <Button
          variant="outline"
          onClick={() => {
            setHasFailed(false);
            setAttempt((count) => count + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );
  }
  if (startRecipe === null) {
    return <LoadingState label="Getting your brand ready…" className="flex-1 justify-center py-24" />;
  }
  return <LoadedGraphicEditor {...props} startRecipe={startRecipe} />;
}

function LoadedGraphicEditor({ sessionId, startRecipe, saveLabel, onSaved, secondaryAction }: GraphicEditorProps & { startRecipe: GraphicRecipe }) {
  const history = useGraphicHistory(startRecipe);
  const recipe = history.value;
  const [fonts, setFonts] = useState<GraphicFonts | null>(null);
  const [hasFontFailed, setHasFontFailed] = useState(false);
  const [loadedProduct, setLoadedProduct] = useState<{ url: string; product: GraphicProduct | null; message: string | null } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let isCancelled = false;
    void requestGraphicFonts(startRecipe.brand.font).then((loaded) => {
      if (!isCancelled) {
        setFonts(loaded);
        setHasFontFailed(loaded === null);
      }
    });
    return () => {
      isCancelled = true;
    };
  }, [startRecipe.brand.font]);

  const { productUrl } = recipe;
  useEffect(() => {
    if (productUrl === null) {
      return;
    }
    let isCancelled = false;
    void requestGraphicProduct(productUrl).then((result) => {
      if (!isCancelled) {
        setLoadedProduct(result.isOk ? { url: productUrl, product: result.product, message: null } : { url: productUrl, product: null, message: result.message });
      }
    });
    return () => {
      isCancelled = true;
    };
  }, [productUrl]);
  const currentProduct = loadedProduct !== null && loadedProduct.url === productUrl ? loadedProduct : null;
  const product = currentProduct?.product ?? null;
  const isProductLoading = productUrl !== null && currentProduct === null;

  function change(patch: GraphicPatch, key: string | null = null) {
    history.change((current) => applyGraphicPatch({ recipe: current, patch }), key);
  }

  /*
    One undo for everything here, words included: a text field's own undo
    does not know about the Accent button and would scramble the headline.
  */
  function handleShortcuts(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) {
        history.redo();
      } else {
        history.undo();
      }
    }
  }

  const isHeadlineEmpty = recipe.headline.replace(/[*\s]/g, "") === "";

  async function save() {
    setIsSaving(true);
    setSaveError(null);
    const result = await requestBakedGraphic({ sessionId, recipe });
    setIsSaving(false);
    if (!result.isOk) {
      setSaveError(result.message);
      return;
    }
    onSaved({ url: result.url, alt: result.alt });
  }

  if (fonts === null) {
    return hasFontFailed ? (
      <div className="flex flex-1 items-center justify-center p-10">
        <InlineError>We couldn&rsquo;t load your brand&rsquo;s font. Reload the page to try again.</InlineError>
      </div>
    ) : (
      <LoadingState label="Getting your brand ready…" className="flex-1 justify-center py-24" />
    );
  }

  const drawable = isHeadlineEmpty ? { ...recipe, headline: "Your headline" } : recipe;
  const shownProduct = product ?? PLACEHOLDER_PRODUCT;
  const isProductMissing = recipe.layout !== "type" && productUrl === null;
  const findings = checkGraphic({ recipe: drawable, layout: computeGraphicLayout({ recipe: drawable, product: shownProduct, fonts }), fonts });
  const isNudged = recipe.productX !== 0 || recipe.productY !== 0 || recipe.productScale !== 1;

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row" onKeyDown={handleShortcuts} data-testid="graphic-editor">
      <section aria-label="Picture" className="flex min-w-0 shrink-0 flex-col bg-muted/40 lg:min-h-0 lg:flex-1 lg:shrink">
        <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b bg-background px-4">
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
          <Select value={recipe.size} onValueChange={(value) => change({ size: value as GraphicSizeId })}>
            <SelectTrigger size="sm" aria-label="Size" data-testid="graphic-size">
              <SelectValue>{(value: GraphicSizeId) => `${GRAPHIC_SIZES[value].label} · ${GRAPHIC_SIZES[value].width} × ${GRAPHIC_SIZES[value].height}`}</SelectValue>
            </SelectTrigger>
            <SelectContent align="end">
              {GRAPHIC_SIZE_IDS.map((id) => (
                <SelectItem key={id} value={id}>
                  {GRAPHIC_SIZES[id].label} · {GRAPHIC_SIZES[id].width} × {GRAPHIC_SIZES[id].height}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <GraphicStage
          recipe={drawable}
          product={shownProduct}
          canMove={product !== null && recipe.layout !== "type"}
          fonts={fonts}
          isProductLoading={isProductLoading}
          onMove={(position) => change(position, "drag")}
          onMoveEnd={history.settle}
        />

        <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-t bg-background px-4 py-2 text-sm" aria-live="polite" data-testid="graphic-checks">
          {isProductMissing ? (
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <ImagePlusIcon className="size-4" aria-hidden />
              Add a screenshot or product photo, or pick Words only.
            </span>
          ) : findings.length === 0 ? (
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <CheckIcon className="size-4 text-success" aria-hidden />
              Reads well in an inbox
            </span>
          ) : (
            findings.map((finding) => (
              <span key={finding.id} className="flex min-h-8 items-center gap-1.5 rounded-lg border bg-card pr-1 pl-2.5">
                <TriangleAlertIcon className="size-4 text-warning" aria-hidden />
                <span className="pr-1.5">{finding.message}</span>
                {finding.fix === null ? null : (
                  <Button variant="soft" size="xs" onClick={() => change(finding.fix!)} aria-label={`Fix: ${finding.message}`}>
                    Fix
                  </Button>
                )}
              </span>
            ))
          )}
        </div>
      </section>

      <aside aria-label="Graphic settings" className="flex min-h-0 shrink-0 flex-col border-t bg-background lg:w-88 lg:border-t-0 lg:border-l">
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">Layout</legend>
            <div className="grid grid-cols-4 gap-2">
              {GRAPHIC_LAYOUT_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={recipe.layout === id}
                  onClick={() => change({ layout: id })}
                  className="group flex flex-col gap-1 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                >
                  <span
                    className={cn(
                      "flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-lg border bg-muted/60 p-1 group-hover:border-foreground/30",
                      recipe.layout === id && "border-primary ring-1 ring-primary group-hover:border-primary",
                    )}
                  >
                    <GraphicPreview
                      recipe={{ ...drawable, layout: id, productX: 0, productY: 0, productScale: 1, textScale: 1 }}
                      product={shownProduct}
                      fonts={fonts}
                      className={cn("rounded-[3px]", GRAPHIC_SIZES[recipe.size].width >= GRAPHIC_SIZES[recipe.size].height ? "w-full" : "h-full")}
                    />
                  </span>
                  <span className={cn("px-0.5 text-xs", recipe.layout === id ? "font-medium" : "text-muted-foreground")}>{GRAPHIC_LAYOUT_LABELS[id]}</span>
                </button>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Product</span>
            {recipe.layout === "type" ? (
              <p className="text-sm text-muted-foreground">This layout is words only. Pick another to show a product.</p>
            ) : (
              <>
                {productUrl !== null ? (
                  <div className="flex items-center gap-3 rounded-lg border p-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={productUrl} alt="" className="size-12 shrink-0 rounded-md bg-muted object-cover object-top" />
                    <div className="flex min-w-0 flex-1 gap-1.5">
                      <GraphicProductPicker sessionId={sessionId} onPick={(url) => change({ productUrl: url })}>
                        Change
                      </GraphicProductPicker>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Remove the product"
                      onClick={() => history.change((current) => ({ ...current, productUrl: null }))}
                    >
                      <XIcon />
                    </Button>
                  </div>
                ) : (
                  <GraphicProductPicker sessionId={sessionId} onPick={(url) => change({ productUrl: url })} isFullWidth>
                    <ImagePlusIcon />
                    Add a screenshot or product photo
                  </GraphicProductPicker>
                )}
                {currentProduct?.message ? <InlineError>{currentProduct.message}</InlineError> : null}
                {product !== null ? (
                  <div className="flex items-center gap-3 pt-1">
                    <span className="w-9 shrink-0 text-sm text-muted-foreground" id="graphic-product-size">
                      Size
                    </span>
                    <Slider
                      aria-labelledby="graphic-product-size"
                      min={0.6}
                      max={2}
                      step={0.02}
                      value={[recipe.productScale]}
                      onValueChange={(value) => change({ productScale: Array.isArray(value) ? value[0]! : (value as number) }, "product-scale")}
                      onValueCommitted={history.settle}
                    />
                    <IconButtonTooltip label="Reset size and position">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Reset size and position"
                        disabled={!isNudged}
                        onClick={() => change({ productX: 0, productY: 0, productScale: 1 })}
                      >
                        <RotateCcwIcon />
                      </Button>
                    </IconButtonTooltip>
                  </div>
                ) : null}
              </>
            )}
          </div>

          <div className="flex flex-col gap-4">
            <HeadlineField value={recipe.headline} onChange={(headline) => history.change((current) => ({ ...current, headline }), "headline")} onAccent={(headline) => change({ headline })} onBlur={history.settle} />
            <div className="flex items-center gap-3">
              <span className="w-9 shrink-0 text-sm text-muted-foreground" id="graphic-text-size">
                Size
              </span>
              <Slider
                aria-labelledby="graphic-text-size"
                min={0.6}
                max={1.4}
                step={0.02}
                value={[recipe.textScale]}
                onValueChange={(value) => change({ textScale: Array.isArray(value) ? value[0]! : (value as number) }, "text-scale")}
                onValueCommitted={history.settle}
              />
            </div>
            <WordsField label="Supporting line" value={recipe.sub} maxLength={MAX_GRAPHIC_SUB_LENGTH} onChange={(sub) => change({ sub }, "sub")} onBlur={history.settle} />
            <WordsField label="Label" value={recipe.tag} placeholder="New, Spring 2026" maxLength={MAX_GRAPHIC_LABEL_LENGTH} onChange={(tag) => change({ tag }, "tag")} onBlur={history.settle} />
            <WordsField
              label="Button"
              hint="Leave empty for emails. A real button below the picture can be clicked."
              value={recipe.cta}
              maxLength={MAX_GRAPHIC_LABEL_LENGTH}
              onChange={(cta) => change({ cta }, "cta")}
              onBlur={history.settle}
            />
          </div>

          <fieldset>
            <legend className="mb-2 text-sm font-medium">Background</legend>
            <div className="grid grid-cols-4 gap-2">
              {GRAPHIC_GROUND_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={recipe.ground === id}
                  onClick={() => change({ ground: id })}
                  className="flex flex-col gap-1 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                >
                  <span
                    className={cn("h-9 w-full rounded-lg border", recipe.ground === id && "ring-2 ring-primary ring-offset-2 ring-offset-background")}
                    style={{ backgroundColor: recipe.brand.colors[id] }}
                  />
                  <span className={cn("px-0.5 pt-0.5 text-xs", recipe.ground === id ? "font-medium" : "text-muted-foreground")}>{GRAPHIC_GROUND_LABELS[id]}</span>
                </button>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="graphic-logo">Logo</Label>
              <Switch
                id="graphic-logo"
                checked={recipe.hasLogo && recipe.brand.logos.length > 0}
                disabled={recipe.brand.logos.length === 0}
                onCheckedChange={(hasLogo) => change({ hasLogo })}
              />
            </div>
            {recipe.brand.logos.length === 0 ? (
              <p className="text-xs text-muted-foreground">Add a logo in Brand and it shows here.</p>
            ) : recipe.hasLogo ? (
              <Select value={recipe.logoTone} onValueChange={(value) => change({ logoTone: value as GraphicLogoTone })}>
                <SelectTrigger size="sm" className="w-full" aria-label="Logo color">
                  <SelectValue>{(value: GraphicLogoTone) => LOGO_TONE_LABELS[value]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {GRAPHIC_LOGO_TONES.map((tone) => (
                    <SelectItem key={tone} value={tone}>
                      {LOGO_TONE_LABELS[tone]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 flex-col gap-2 border-t p-4">
          {saveError !== null ? <InlineError>{saveError}</InlineError> : null}
          <div className="flex items-center justify-end gap-2">
            {secondaryAction}
            <Button disabled={isSaving || isHeadlineEmpty || isProductMissing || (recipe.layout !== "type" && product === null)} onClick={() => void save()} data-testid="graphic-save">
              {isSaving ? <Loader2 className="animate-spin" /> : null}
              {isSaving ? "Saving…" : saveLabel}
            </Button>
          </div>
          <p className="sr-only">Alt text: {describeGraphic(drawable)}</p>
        </div>
      </aside>
    </div>
  );
}

/*
  The picture at the largest size that fits. Dragging anywhere on it moves
  the product, because the words and the logo hold their alignment.
*/
function GraphicStage({
  recipe,
  product,
  canMove,
  fonts,
  isProductLoading,
  onMove,
  onMoveEnd,
}: {
  recipe: GraphicRecipe;
  product: GraphicProduct;
  canMove: boolean;
  fonts: GraphicFonts;
  isProductLoading: boolean;
  onMove: (position: { productX: number; productY: number }) => void;
  onMoveEnd: () => void;
}) {
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; productX: number; productY: number; width: number } | null>(null);
  const { width, height } = GRAPHIC_SIZES[recipe.size];

  function moveTo(productX: number, productY: number) {
    function clamp(value: number) {
      return Math.min(60, Math.max(-60, Math.round(value * 10) / 10));
    }
    onMove({ productX: clamp(productX), productY: clamp(productY) });
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (!canMove || event.button !== 0) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      productX: recipe.productX,
      productY: recipe.productY,
      width: event.currentTarget.getBoundingClientRect().width,
    };
  }

  function drag(event: PointerEvent<HTMLDivElement>) {
    const start = dragRef.current;
    if (start === null || start.pointerId !== event.pointerId) {
      return;
    }
    moveTo(start.productX + ((event.clientX - start.startX) / start.width) * 100, start.productY + ((event.clientY - start.startY) / start.width) * 100);
  }

  function endDrag() {
    if (dragRef.current !== null) {
      dragRef.current = null;
      onMoveEnd();
    }
  }

  function nudge(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 5 : 1;
    const direction = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (canMove && direction !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      moveTo(recipe.productX + direction[0]!, recipe.productY + direction[1]!);
    }
  }

  return (
    <div className="flex min-h-72 flex-1 items-center justify-center p-6 [container-type:size] lg:min-h-0 lg:p-10">
      <div
        role={canMove ? "application" : "img"}
        aria-label={canMove ? `${describeGraphic(recipe)} Drag or use the arrow keys to move the product.` : describeGraphic(recipe)}
        tabIndex={canMove ? 0 : undefined}
        onPointerDown={startDrag}
        onPointerMove={drag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={nudge}
        onBlur={onMoveEnd}
        className={cn(
          "relative rounded-sm shadow-lg ring-1 ring-foreground/10 outline-none focus-visible:ring-2 focus-visible:ring-ring",
          canMove && "cursor-grab touch-none active:cursor-grabbing",
        )}
        style={{ width: `min(100cqw, calc(100cqh * ${width / height}), ${width}px)` }}
        data-testid="graphic-stage"
      >
        <GraphicPreview recipe={recipe} product={product} fonts={fonts} className="rounded-sm" />
        {isProductLoading ? (
          <span className="absolute right-3 bottom-3 flex items-center gap-1.5 rounded-lg bg-background/90 px-2.5 py-1.5 text-xs shadow-sm">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            Reading the image
          </span>
        ) : canMove && recipe.productX === 0 && recipe.productY === 0 ? (
          <span className="pointer-events-none absolute right-3 bottom-3 hidden items-center gap-1.5 rounded-lg bg-background/90 px-2.5 py-1.5 text-xs shadow-sm lg:flex">
            <MoveIcon className="size-3.5" aria-hidden />
            Drag to move the product
          </span>
        ) : null}
      </div>
    </div>
  );
}

function HeadlineField({
  value,
  onChange,
  onAccent,
  onBlur,
}: {
  value: string;
  onChange: (headline: string) => void;
  /*
    Its own undo step, apart from the typing around it.
  */
  onAccent: (headline: string) => void;
  onBlur: () => void;
}) {
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex h-7 items-center justify-between gap-2">
        <Label htmlFor="graphic-headline">Headline</Label>
        <Button
          variant="ghost"
          size="xs"
          title="Select words, then set them in your accent color"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            const field = fieldRef.current;
            if (field !== null) {
              const next = toggleAccent({ text: value, start: field.selectionStart, end: field.selectionEnd });
              if (next.length <= MAX_GRAPHIC_HEADLINE_LENGTH) {
                onAccent(next);
              }
            }
          }}
        >
          <HighlighterIcon />
          Accent
        </Button>
      </div>
      <Textarea id="graphic-headline" ref={fieldRef} value={value} maxLength={MAX_GRAPHIC_HEADLINE_LENGTH} onChange={(event) => onChange(event.target.value)} onBlur={onBlur} />
      <p className="text-xs text-muted-foreground">Words between *asterisks* take your accent color.</p>
    </div>
  );
}

function WordsField({
  label,
  hint,
  value,
  placeholder = "Optional",
  maxLength,
  onChange,
  onBlur,
}: {
  label: string;
  hint?: string;
  value: string;
  placeholder?: string;
  maxLength: number;
  onChange: (value: string) => void;
  onBlur: () => void;
}) {
  const id = `graphic-${label.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={value} placeholder={placeholder} maxLength={maxLength} onChange={(event) => onChange(event.target.value)} onBlur={onBlur} aria-describedby={hint === undefined ? undefined : `${id}-hint`} />
      {hint === undefined ? null : (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}
