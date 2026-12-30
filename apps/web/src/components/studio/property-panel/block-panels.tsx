"use client";

import {
  BORDER_STYLES,
  BUTTON_FONT_SIZE_RANGE,
  CODE_BLOCK_LANGUAGES,
  getDoesShapeOverrideFillRow,
  getImageAvailableWidth,
  getImageWidthHint,
  getShapeCropAspect,
  resolveBlockStyles,
  TEXT_LETTER_SPACING_RANGE,
  TEXT_LINE_HEIGHT_RANGE,
  type BorderStyle,
  type TextTransform,
  type ButtonBlock,
  type CodeBlock,
  type CodeBlockLanguage,
  type CodeBlockTheme,
  type ColumnBlock,
  type DividerBlock,
  type ImageBlock,
  type LinkBlock,
  type RowBlock,
  type SectionBlock,
  type SectionSpacing,
  type SectionSurface,
  type SpacerBlock,
  type TextBlock,
} from "@flock/email-sdk";
import {
  AlignField,
  ColorField,
  DropdownField,
  NumberField,
  PercentSliderField,
  SelectField,
  TextField,
} from "./fields";
import { EMAIL_SAFE_FONT_OPTIONS } from "../text-editor/email-safe-fonts";
import { BrandLogoPromptRow } from "./BrandLogoPromptRow";
import { BrandSocialFillRow } from "./BrandSocialFillRow";
import { GenerateImageField } from "./GenerateImageField";
import { RemoveBackgroundField } from "./RemoveBackgroundField";
import { AnimateImagesField } from "./AnimateImagesField";
import { FontSizeField } from "./FontSizeField";
import { HeadingFitField } from "./HeadingFitField";
import { GraphicField } from "./GraphicField";
import { ImageSourceField } from "./ImageSourceField";
import { ImageFillRowField } from "./ImageFillRowField";
import { ImageFocalPointField } from "./ImageFocalPointField";
import { ImageShapeField } from "./ImageShapeField";
import { getCanFillRow } from "@/components/studio/image-fill-row";
import { getImageWidthForPercent, getImageWidthSliderState, MIN_IMAGE_WIDTH_PERCENT } from "@/components/studio/image-width";
import { measureFillRowForBlock } from "@/components/studio/use-fill-row-measure";
import { useEditorStore } from "@/lib/editor-store";
import { PaddingFields } from "./PaddingFields";
import { BadgeFields, BoxStyleFields, GradientFields, ShadowFields } from "./BoxStyleFields";
import { TextareaField } from "./TextareaField";
import { BackgroundImageFields, type BackgroundImageProperties } from "./BackgroundImageFields";
import { BackgroundOverlayFields } from "./BackgroundOverlayFields";
import { getBlockPropertyHelp, type DescribableBlockType } from "./schema-help";
import { useCommitBlockProperties, useResolvedGlobals } from "./usePanelDispatch";
import { PanelSectionHeading } from "@/components/studio/PanelSectionHeading";
import { ImageCropField } from "@/components/studio/image-crop/ImageCropField";
import { useState } from "react";
import { FilmIcon, LayoutDashboardIcon, SparklesIcon } from "lucide-react";
import { CheckerboardIcon } from "@/components/ui/checkerboard-icon";
import { Button } from "@/components/ui/button";
import { requestToolbarSurfaceOpen } from "@/lib/ui-surfaces";
import { getActiveImageRunTool, useImagePreviewStore, type ImageRunTool } from "@/lib/image-preview-store";
import { useImageCropActions } from "@/components/studio/image-crop/use-image-crop-actions";

/*
  Per-block property editors. Every control dispatches
  `updateBlockProperties` on each input event (the canvas tracks live); the
  store's undo-stack coalescing keeps undo at one entry per gesture. Optional
  style fields are clearable overrides: clearing dispatches
  `{ key: undefined }`, which the SDK's shallow merge removes so the
  global/renderer default applies again.

  The text panel edits ONLY block-level fields (padding / color / alignment /
  typography overrides); rich-text content editing lives inline on the canvas.
*/

const help = (blockType: DescribableBlockType) => (propertyKey: string) =>
  getBlockPropertyHelp({ blockType, propertyKey });

/*
  Sentence-case labels for the SDK's border-style vocabulary.
*/
const BORDER_STYLE_OPTIONS: ReadonlyArray<{ value: BorderStyle; label: string }> = BORDER_STYLES.map(
  (style) => ({ value: style, label: `${style[0]!.toUpperCase()}${style.slice(1)}` }),
);


/*
  ---------------------------------------------------------------------------
  Button
  ---------------------------------------------------------------------------
*/

const BUTTON_FONT_WEIGHT_OPTIONS = [
  { value: "400", label: "Regular" },
  { value: "500", label: "Medium" },
  { value: "600", label: "Semibold" },
  { value: "700", label: "Bold" },
  { value: "800", label: "Extra bold" },
];

export function ButtonPanel({ block }: { block: ButtonBlock }) {
  const commit = useCommitBlockProperties(block.id);
  const globals = useResolvedGlobals();
  const { properties } = block;
  const helpFor = help("button");
  const resolved = resolveBlockStyles(globals, block);

  return (
    <div className="space-y-4 p-4">
      <TextField
        label="Label"
        value={properties.label}
        helpText={helpFor("label")}
        onCommit={(value) => commit({ label: value })}
      />
      <TextField
        label="Link"
        value={properties.href}
        placeholder="https://"
        helpText={helpFor("href")}
        onCommit={(value) => commit({ href: value })}
      />
      <AlignField
        label="Alignment"
        value={properties.align}
        isClearable
        helpText={helpFor("align")}
        onCommit={(value) => commit({ align: value })}
      />
      <ColorField
        label="Background"
        value={properties.backgroundColor}
        fallbackColor={globals.buttonBackgroundColor}
        isClearable
        helpText={helpFor("backgroundColor")}
        onCommit={(value) => commit({ backgroundColor: value })}
      />
      <GradientFields
        gradient={properties.backgroundGradient}
        backgroundColor={resolved.backgroundColor}
        helpText={helpFor("backgroundGradient")}
        onCommit={(backgroundGradient) => commit({ backgroundGradient })}
      />
      <ColorField
        label="Text color"
        value={properties.textColor}
        fallbackColor={globals.buttonTextColor}
        isClearable
        helpText={helpFor("textColor")}
        onCommit={(value) => commit({ textColor: value })}
      />
      <ColorField
        label="Border color"
        value={properties.borderColor}
        fallbackColor={globals.buttonBorderColor}
        isClearable
        helpText={helpFor("borderColor")}
        onCommit={(value) => commit({ borderColor: value })}
      />
      <DropdownField
        label="Border style"
        value={resolved.borderStyle}
        options={BORDER_STYLE_OPTIONS}
        helpText={helpFor("borderStyle")}
        onCommit={(value) => commit({ borderStyle: value as BorderStyle })}
      />
      <div className="grid grid-cols-2 gap-2">
        <NumberField
          label="Border radius"
          value={properties.borderRadius}
          isClearable
          min={0}
          placeholder={String(globals.buttonBorderRadius)}
          helpText={helpFor("borderRadius")}
          onCommit={(value) => commit({ borderRadius: value })}
        />
        <NumberField
          label="Border size"
          value={properties.borderSize}
          isClearable
          min={0}
          placeholder={String(globals.buttonBorderSize)}
          helpText={helpFor("borderSize")}
          onCommit={(value) => commit({ borderSize: value })}
        />
        <NumberField
          label="Inner horiz."
          value={properties.horizontalPadding}
          isClearable
          min={0}
          placeholder={String(globals.buttonHorizontalPadding)}
          helpText={helpFor("horizontalPadding")}
          onCommit={(value) => commit({ horizontalPadding: value })}
        />
        <NumberField
          label="Inner vert."
          value={properties.verticalPadding}
          isClearable
          min={0}
          placeholder={String(globals.buttonVerticalPadding)}
          helpText={helpFor("verticalPadding")}
          onCommit={(value) => commit({ verticalPadding: value })}
        />
      </div>
      <DropdownField
        label="Font"
        value={resolved.fontFamily}
        options={EMAIL_SAFE_FONT_OPTIONS}
        isFontPreview
        helpText={helpFor("fontFamily")}
        onCommit={(value) => commit({ fontFamily: value })}
      />
      <div className="grid grid-cols-2 gap-2">
        <NumberField
          label="Text size"
          value={properties.fontSize}
          isClearable
          min={BUTTON_FONT_SIZE_RANGE.min}
          max={BUTTON_FONT_SIZE_RANGE.max}
          unit="px"
          placeholder="16"
          helpText={helpFor("fontSize")}
          onCommit={(value) => commit({ fontSize: value })}
        />
        <NumberField
          label="Letter spacing"
          value={properties.letterSpacing}
          isClearable
          min={TEXT_LETTER_SPACING_RANGE.min}
          max={TEXT_LETTER_SPACING_RANGE.max}
          step={0.5}
          unit="px"
          placeholder="0"
          helpText={helpFor("letterSpacing")}
          onCommit={(value) => commit({ letterSpacing: value })}
        />
      </div>
      <DropdownField
        label="Text weight"
        value={String(properties.fontWeight ?? 400)}
        options={BUTTON_FONT_WEIGHT_OPTIONS}
        helpText={helpFor("fontWeight")}
        onCommit={(value) =>
          commit({ fontWeight: value === "400" ? undefined : (Number(value) as ButtonBlock["properties"]["fontWeight"]) })
        }
      />
      <ShadowFields
        shadow={properties.shadow}
        helpText={helpFor("shadow")}
        onCommit={(shadow) => commit({ shadow })}
      />
      <PaddingFields blockType="button" properties={properties} resolvedPadding={resolved} onCommitPadding={commit} />
    </div>
  );
}

/*
  ---------------------------------------------------------------------------
  Image
  ---------------------------------------------------------------------------
*/

export function ImagePanel({ block }: { block: ImageBlock }) {
  const commit = useCommitBlockProperties(block.id);
  const globals = useResolvedGlobals();
  const { properties } = block;
  const helpFor = help("image");
  const resolved = resolveBlockStyles(globals, block);
  const { applyCircleShape } = useImageCropActions(block);
  const canFillRow = useEditorStore((state) => getCanFillRow(state.doc, block.id));
  /*
    Crop position only means something while an automatic crop applies:
    a proportion from the aspect or shape, or fill row (before its first
    measurement too). A crop the user saved replaces all of them.
  */
  const isAutoCropped =
    getShapeCropAspect(properties) !== null || (properties.fillRow !== undefined && !getDoesShapeOverrideFillRow(properties));
  /*
    Fill row takes the column's whole width, so while it is on the width
    slider has nothing to set; a shape that holds its own proportion
    (circle, arch) keeps fill row from applying at all.
  */
  const isFillOverriddenByShape = properties.fillRow !== undefined && getDoesShapeOverrideFillRow(properties);
  const isFillingColumn = properties.fillRow !== undefined && !isFillOverriddenByShape;
  const doc = useEditorStore((state) => state.doc);
  /*
    Recomputed only when the document changes (the React Compiler memoizes
    it on doc and block.id), never on selection or hover updates.
  */
  const availableWidth = getImageAvailableWidth(doc, block.id) ?? globals.contentWidth;
  const widthSlider = getImageWidthSliderState({ width: properties.width, availableWidth });
  /*
    Generate with AI and Remove background fold into buttons in the tools
    row and open on demand, one at a time; a tool stays open while its run
    is going or its results wait.
  */
  const [openTool, setOpenTool] = useState<{ blockId: string; tool: ImageRunTool } | null>(null);
  const activeRunTool = useImagePreviewStore((state) => getActiveImageRunTool(state, block.id));
  const shownTool: ImageRunTool | null = activeRunTool ?? (openTool?.blockId === block.id ? openTool.tool : null);
  const isGenerateOpen = shownTool === "generate";
  const isRemoveBackgroundOpen = shownTool === "remove-background";
  const isAnimateOpen = shownTool === "animate";
  function toggleTool(tool: ImageRunTool) {
    if (activeRunTool !== null) {
      return;
    }
    setOpenTool(shownTool === tool ? null : { blockId: block.id, tool });
  }

  return (
    <div className="space-y-4 p-4">
      <ImageSourceField
        helpText={helpFor("src")}
        isLogo={properties.role === "logo"}
        onCommitSrc={(src) => commit({ src })}
      />
      {/*
        brand-kit-v2 §5: a block MARKED as the logo says where its image is
        SUPPOSED to come from, directly under the source input the answer would
        otherwise have to be pasted into (owner ask). A missing kit logo is
        asked for here rather than left silent, and the kit's logo can be
        pushed to every logo block at once. Ordinary images render nothing
        extra.
      */}
      {properties.role === "logo" && <BrandLogoPromptRow blockId={block.id} />}
      {/*
        Transforms: the actions that change the picture itself, two to a
        row so every label has room; Remove background takes a full row
        because its label does not fit in half of one. Crop comes first because its handles
        go on the canvas; Generate, Remove background and Animate unfold
        their cards inside this section, one at a time.
      */}
      <section className="space-y-1.5" aria-labelledby={`${block.id}-transforms`} data-testid="image-panel-transforms">
        <p id={`${block.id}-transforms`} className="text-xs text-muted-foreground">
          Transforms
        </p>
        <ImageCropField
          block={block}
          extraActions={
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-w-0"
                data-testid="image-panel-grid"
                title="Arrange this and other photos in a grid"
                onClick={() => requestToolbarSurfaceOpen("image-grid")}
              >
                <LayoutDashboardIcon />
                Grid
              </Button>
              <Button
                type="button"
                variant={isGenerateOpen ? "secondary" : "outline"}
                size="sm"
                className="min-w-0"
                aria-expanded={isGenerateOpen}
                data-testid="image-panel-generate"
                title="Generate an image with AI"
                onClick={() => toggleTool("generate")}
              >
                <SparklesIcon />
                Generate
              </Button>
              <Button
                type="button"
                variant={isAnimateOpen ? "secondary" : "outline"}
                size="sm"
                className="min-w-0"
                aria-expanded={isAnimateOpen}
                data-testid="image-panel-animate"
                title="Play several images in turn as an animated GIF"
                onClick={() => toggleTool("animate")}
              >
                <FilmIcon />
                Animate
              </Button>
              <Button
                type="button"
                variant={isRemoveBackgroundOpen ? "secondary" : "outline"}
                size="sm"
                className="col-span-2 min-w-0"
                aria-expanded={isRemoveBackgroundOpen}
                data-testid="image-panel-remove-background"
                title="Cut the subject out of its background"
                onClick={() => toggleTool("remove-background")}
              >
                <CheckerboardIcon />
                Remove background
              </Button>
              {properties.role === "logo" ? null : <GraphicField key={block.id} src={properties.src} alt={properties.alt} onCommit={commit} />}
            </>
          }
        />
        {isGenerateOpen ? (
          <GenerateImageField
            key={block.id}
            blockId={block.id}
            currentSrc={properties.src}
            onClose={() => setOpenTool(null)}
          />
        ) : null}
        {isRemoveBackgroundOpen ? (
          <RemoveBackgroundField
            key={block.id}
            blockId={block.id}
            currentSrc={properties.src}
            currentAlt={properties.alt}
            onClose={() => setOpenTool(null)}
          />
        ) : null}
        {isAnimateOpen ? (
          <AnimateImagesField
            key={block.id}
            blockId={block.id}
            currentSrc={properties.src}
            currentAlt={properties.alt}
            onClose={() => setOpenTool(null)}
          />
        ) : null}
      </section>
      <TextField
        label="Alt text"
        value={properties.alt}
        emptyBehavior="commit"
        placeholder="Describe the image"
        helpText={helpFor("alt")}
        onCommit={(value) => commit({ alt: value ?? "" })}
      />
      {/*
        Width as a SCALE slider of the image's CONTAINER (its column, or the
        section's content box): 100% is the widest it can really render, so
        every position changes the image. The stored property stays pixels
        (the schema's `width`), the readout shows the pixels it renders at,
        and clearing restores "natural". See ../image-width.
      */}
      {isFillingColumn ? (
        <div className="space-y-1" data-slot="panel-field">
          <p className="text-xs font-medium text-muted-foreground">Width</p>
          <p className="text-xs text-muted-foreground">
            Full column width ({availableWidth}px) while Fill column height is on.
          </p>
        </div>
      ) : (
        <PercentSliderField
          label="Width"
          valuePercent={widthSlider.valuePercent}
          min={MIN_IMAGE_WIDTH_PERCENT}
          max={100}
          step={1}
          detailText={
            widthSlider.renderedWidth !== undefined ? `${widthSlider.renderedWidth}px of ${availableWidth}px` : undefined
          }
          clearedLabel="natural"
          helpText={helpFor("width")}
          onCommit={(percent) => commit({ width: getImageWidthForPercent({ percent, availableWidth }) })}
          onClear={() => commit({ width: undefined })}
        />
      )}
      <AlignField
        label="Alignment"
        value={properties.align}
        isClearable
        helpText={helpFor("align")}
        onCommit={(value) => commit({ align: value })}
      />
      <ImageShapeField
        label="Shape"
        properties={properties}
        sizing={{
          cornerRadius: resolved.borderRadius,
          displayWidth: getImageWidthHint(properties, globals.contentWidth),
        }}
        helpText={helpFor("shape")}
        /*
          Picking the circle crops a non-square image to its centered square
          in the same edit, so it comes out round rather than oval.
        */
        onCommit={(patch) =>
          patch.shape === "circle" && properties.shape !== "circle"
            ? void applyCircleShape()
            : commit({ ...patch })
        }
      />
      {/*
        Offered only in a multi-column row, or kept visible so an image
        moved out of one can still be switched off.
      */}
      {(canFillRow || properties.fillRow !== undefined) && (
        <ImageFillRowField
          isFillingRow={properties.fillRow !== undefined}
          isOverriddenByShape={isFillOverriddenByShape}
          onCommit={(isFillingRow) => {
            if (!isFillingRow) {
              commit({ fillRow: undefined });
              return;
            }
            /*
              Measured now, for the box the image will fill: filling drops
              the space below the image, so that height is handed back.
            */
            const fillStyles = resolveBlockStyles(globals, {
              ...block,
              properties: { ...properties, fillRow: {} },
            });
            const ratio = measureFillRowForBlock(block.id, {
              reclaimedHeight: resolved.paddingBottom - fillStyles.paddingBottom,
            });
            commit({ fillRow: ratio === null ? {} : { ratio: Math.round(ratio * 10_000) / 10_000 } });
          }}
        />
      )}
      {isAutoCropped && (
        <ImageFocalPointField
          src={properties.src}
          value={properties.focalPoint}
          helpText={helpFor("focalPoint")}
          onCommit={(focalPoint) => commit({ focalPoint })}
        />
      )}
      <ColorField
        label="Background"
        value={properties.backgroundColor}
        /*
          Unset image backgrounds are transparent — the content background
          shows through, so it is the value the user actually sees.
        */
        fallbackColor={globals.contentBackgroundColor}
        isClearable
        transparentWhenUnset
        helpText={helpFor("backgroundColor")}
        onCommit={(value) => commit({ backgroundColor: value })}
      />
      <TextField
        label="Link"
        value={properties.href}
        emptyBehavior="clear"
        placeholder="https://"
        helpText={helpFor("href")}
        onCommit={(value) => commit({ href: value })}
      />
      {/*
        Border group. Corner radius is a theme-able property (it falls back
        to globals.imageBorderRadius, the image counterpart of the button's
        radius global), so its placeholder shows the inherited value; width,
        style, and color are per-image only.
      */}
      <div className="space-y-2">
        <PanelSectionHeading as="p">Border</PanelSectionHeading>
        <div className="grid grid-cols-2 gap-2">
          <NumberField
            label="Corner radius"
            value={properties.borderRadius}
            isClearable
            min={0}
            placeholder={String(globals.imageBorderRadius)}
            helpText={helpFor("borderRadius")}
            onCommit={(value) => commit({ borderRadius: value })}
          />
          <NumberField
            label="Width"
            value={properties.borderWidth}
            isClearable
            min={0}
            placeholder={String(resolved.borderWidth)}
            helpText={helpFor("borderWidth")}
            onCommit={(value) => commit({ borderWidth: value })}
          />
        </div>
        <DropdownField
          label="Style"
          value={resolved.borderStyle}
          options={BORDER_STYLE_OPTIONS}
          helpText={helpFor("borderStyle")}
          onCommit={(value) => commit({ borderStyle: value as BorderStyle })}
        />
        <ColorField
          label="Color"
          value={properties.borderColor}
          fallbackColor={resolved.borderColor}
          isClearable
          helpText={helpFor("borderColor")}
          onCommit={(value) => commit({ borderColor: value })}
        />
      </div>
      <PaddingFields blockType="image" properties={properties} resolvedPadding={resolved} onCommitPadding={commit} />
    </div>
  );
}

/*
  ---------------------------------------------------------------------------
  Section
  ---------------------------------------------------------------------------
*/

/*
  Theme surface and spacing roles. The first option of each is the default,
  so choosing it clears the property rather than storing a no-op value.
*/
const SECTION_SURFACE_OPTIONS: ReadonlyArray<{ value: SectionSurface; label: string }> = [
  { value: "ground", label: "Ground" },
  { value: "band", label: "Band" },
  { value: "inverse", label: "Inverse" },
];

const SECTION_SPACING_OPTIONS: ReadonlyArray<{ value: SectionSpacing; label: string }> = [
  { value: "regular", label: "Regular" },
  { value: "roomy", label: "Roomy" },
  { value: "spacious", label: "Spacious" },
];

/*
  Picking a band or inverse surface also clears an explicit inner background,
  which would otherwise override the surface color and make the choice look
  like it did nothing. Ground keeps whatever background the section has.
*/
export function surfaceChangeProperties(
  value: SectionSurface | undefined,
): Partial<SectionBlock["properties"]> {
  if (value === undefined || value === "ground") {
    return { surface: undefined };
  }
  return { surface: value, innerBackgroundColor: undefined };
}

export function SectionPanel({ block }: { block: SectionBlock }) {
  const commit = useCommitBlockProperties(block.id);
  const globals = useResolvedGlobals();
  const { properties } = block;
  const helpFor = help("section");
  const resolved = resolveBlockStyles(globals, block);

  return (
    <div className="space-y-4 p-4">
      <SelectField
        label="Surface"
        value={properties.surface ?? "ground"}
        options={SECTION_SURFACE_OPTIONS}
        helpText={helpFor("surface")}
        onCommit={(value) => commit(surfaceChangeProperties(value))}
      />
      <SelectField
        label="Spacing"
        value={properties.spacing ?? "regular"}
        options={SECTION_SPACING_OPTIONS}
        helpText={helpFor("spacing")}
        onCommit={(value) => commit({ spacing: value === "regular" ? undefined : value })}
      />
      <ColorField
        label="Inner background"
        value={properties.innerBackgroundColor}
        fallbackColor={resolved.innerBackgroundColor}
        isClearable
        helpText={helpFor("innerBackgroundColor")}
        onCommit={(value) => commit({ innerBackgroundColor: value })}
      />
      <ColorField
        label="Outer background"
        value={properties.outerBackgroundColor}
        fallbackColor={globals.emailBackgroundColor}
        isClearable
        helpText={helpFor("outerBackgroundColor")}
        onCommit={(value) => commit({ outerBackgroundColor: value })}
      />
      <BackgroundImageFields
        properties={properties as typeof properties & BackgroundImageProperties}
        helpFor={helpFor}
        onCommit={commit}
      />
      {properties.backgroundImageUrl !== undefined && (
        <BackgroundOverlayFields
          overlay={properties.backgroundOverlay}
          helpText={helpFor("backgroundOverlay")}
          onCommit={(overlay) => commit({ backgroundOverlay: overlay })}
        />
      )}
      <PaddingFields blockType="section" properties={properties} resolvedPadding={resolved} onCommitPadding={commit} />
      {/*
        Item 26: fill this section's social row from the brand kit (renders
        only when the section has social links and the kit carries some).
      */}
      <BrandSocialFillRow sectionId={block.id} />
    </div>
  );
}

/*
  ---------------------------------------------------------------------------
  Row
  ---------------------------------------------------------------------------
*/

export function RowPanel({ block }: { block: RowBlock }) {
  const commit = useCommitBlockProperties(block.id);
  const globals = useResolvedGlobals();
  const { properties } = block;
  const helpFor = help("row");
  const resolved = resolveBlockStyles(globals, block);

  return (
    <div className="space-y-4 p-4">
      <div className="space-y-2">
        <PanelSectionHeading as="p">Layout</PanelSectionHeading>
        <NumberField
          label="Column gap"
          value={properties.gap}
          isClearable
          min={0}
          max={80}
          unit="px"
          /*
            Unset, neighbouring columns sit one base spacing apart (the
            automatic gutter), so that is the value shown.
          */
          placeholder={String(globals.baseSpacing)}
          helpText={helpFor("gap")}
          onCommit={(value) => commit({ gap: value })}
        />
        <AlignField
          label="Align columns"
          value={properties.align}
          isClearable
          helpText={helpFor("align")}
          onCommit={(value) => commit({ align: value })}
        />
      </div>
      <BoxStyleFields
        properties={properties}
        resolved={resolved}
        backgroundFallbackColor={globals.contentBackgroundColor}
        helpFor={helpFor}
        onCommit={commit}
      />
      <BackgroundImageFields
        properties={properties as typeof properties & BackgroundImageProperties}
        helpFor={helpFor}
        onCommit={commit}
      />
      <PaddingFields blockType="row" properties={properties} resolvedPadding={resolved} onCommitPadding={commit} />
      <BadgeFields
        badge={properties.badge}
        resolved={resolved}
        helpText={helpFor("badge")}
        onCommit={(badge) => commit({ badge })}
      />
    </div>
  );
}

/*
  ---------------------------------------------------------------------------
  Column
  ---------------------------------------------------------------------------
*/

type ColumnVerticalAlign = NonNullable<ColumnBlock["properties"]["verticalAlign"]>;

const VERTICAL_ALIGN_OPTIONS: ReadonlyArray<{ value: ColumnVerticalAlign; label: string }> = [
  { value: "top", label: "Top" },
  { value: "middle", label: "Middle" },
  { value: "bottom", label: "Bottom" },
];

type ColumnSizing = "share" | "fixed" | "fit";

const COLUMN_SIZING_OPTIONS: ReadonlyArray<{ value: ColumnSizing; label: string }> = [
  { value: "share", label: "Share" },
  { value: "fixed", label: "Fixed" },
  { value: "fit", label: "Fit" },
];

/*
  How a column is sized: a share of the row (widthPercent, or equal), a
  fixed pixel width, or shrunk to its content. `width` wins over
  widthPercent, so Share clears it.
*/
export function getColumnSizing(width: ColumnBlock["properties"]["width"]): ColumnSizing {
  if (width === "fit") {
    return "fit";
  }
  return typeof width === "number" ? "fixed" : "share";
}

const DEFAULT_FIXED_COLUMN_WIDTH = 200;

function columnSizingChangeProperties(sizing: ColumnSizing): Partial<ColumnBlock["properties"]> {
  switch (sizing) {
    case "share":
      return { width: undefined };
    case "fixed":
      return { width: DEFAULT_FIXED_COLUMN_WIDTH };
    case "fit":
      return { width: "fit" };
  }
}

export function ColumnPanel({ block }: { block: ColumnBlock }) {
  const commit = useCommitBlockProperties(block.id);
  const globals = useResolvedGlobals();
  const { properties } = block;
  const helpFor = help("column");
  const resolved = resolveBlockStyles(globals, block);
  const sizing = getColumnSizing(properties.width);

  return (
    <div className="space-y-4 p-4">
      <div className="space-y-2">
        <PanelSectionHeading as="p">Layout</PanelSectionHeading>
        <SelectField
          label="Sizing"
          value={sizing}
          options={COLUMN_SIZING_OPTIONS}
          helpText={helpFor("width")}
          onCommit={(value) => {
            if (value !== undefined && value !== sizing) {
              commit(columnSizingChangeProperties(value));
            }
          }}
        />
        {sizing === "share" && (
          <NumberField
            label="Width (%)"
            value={properties.widthPercent}
            isClearable
            min={1}
            max={100}
            placeholder="auto"
            helpText={helpFor("widthPercent")}
            onCommit={(value) => commit({ widthPercent: value })}
          />
        )}
        {sizing === "fixed" && (
          <NumberField
            label="Width"
            value={typeof properties.width === "number" ? properties.width : undefined}
            min={1}
            max={800}
            unit="px"
            helpText={helpFor("width")}
            onCommit={(value) => {
              if (value !== undefined) {
                commit({ width: value });
              }
            }}
          />
        )}
        <NumberField
          label="Gap"
          value={properties.gap}
          isClearable
          min={0}
          max={80}
          unit="px"
          placeholder="0"
          helpText={helpFor("gap")}
          onCommit={(value) => commit({ gap: value })}
        />
        <SelectField
          label="Vertical align"
          value={properties.verticalAlign}
          options={VERTICAL_ALIGN_OPTIONS}
          isClearable
          helpText={helpFor("verticalAlign")}
          onCommit={(value) => commit({ verticalAlign: value })}
        />
      </div>
      <BoxStyleFields
        properties={properties}
        resolved={resolved}
        backgroundFallbackColor={globals.contentBackgroundColor}
        helpFor={helpFor}
        onCommit={commit}
      />
      <BackgroundImageFields
        properties={properties as typeof properties & BackgroundImageProperties}
        helpFor={helpFor}
        onCommit={commit}
      />
      <PaddingFields blockType="column" properties={properties} resolvedPadding={resolved} onCommitPadding={commit} />
      <BadgeFields
        badge={properties.badge}
        resolved={resolved}
        helpText={helpFor("badge")}
        onCommit={(badge) => commit({ badge })}
      />
    </div>
  );
}

/*
  ---------------------------------------------------------------------------
  Divider
  ---------------------------------------------------------------------------
*/

export function DividerPanel({ block }: { block: DividerBlock }) {
  const commit = useCommitBlockProperties(block.id);
  const globals = useResolvedGlobals();
  const { properties } = block;
  const helpFor = help("divider");
  const resolved = resolveBlockStyles(globals, block);

  return (
    <div className="space-y-4 p-4">
      <ColorField
        label="Color"
        value={properties.color}
        fallbackColor={globals.dividerColor}
        isClearable
        helpText={helpFor("color")}
        onCommit={(value) => commit({ color: value })}
      />
      <NumberField
        label="Thickness (px)"
        value={properties.thickness}
        isClearable
        min={1}
        placeholder="1"
        helpText={helpFor("thickness")}
        onCommit={(value) => commit({ thickness: value })}
      />
      <PaddingFields blockType="divider" properties={properties} resolvedPadding={resolved} onCommitPadding={commit} />
    </div>
  );
}

/*
  ---------------------------------------------------------------------------
  Text (block-level fields only — content editing is inline on the canvas)
  ---------------------------------------------------------------------------
*/

const TEXT_TRANSFORM_OPTIONS: ReadonlyArray<{ value: TextTransform; label: string }> = [
  { value: "none", label: "As typed" },
  { value: "uppercase", label: "Uppercase" },
];

export function TextPanel({ block }: { block: TextBlock }) {
  const commit = useCommitBlockProperties(block.id);
  const globals = useResolvedGlobals();
  const { properties } = block;
  const helpFor = help("text");
  const resolved = resolveBlockStyles(globals, block);

  return (
    <div className="space-y-4 p-4">
      <ColorField
        label="Text color"
        value={properties.textColor}
        /*
          No single resolved value exists (headings and paragraphs differ);
          body text color is the honest representative so the field always
          shows the doc's current effective value instead of a blank input.
        */
        fallbackColor={globals.paragraphTextColor}
        isClearable
        helpText={helpFor("textColor")}
        onCommit={(value) => commit({ textColor: value })}
      />
      <ColorField
        label="Background"
        value={properties.backgroundColor}
        /*
          Unset text backgrounds are transparent — the content background
          shows through, so it is the value the user actually sees.
        */
        fallbackColor={globals.contentBackgroundColor}
        isClearable
        transparentWhenUnset
        helpText={helpFor("backgroundColor")}
        onCommit={(value) => commit({ backgroundColor: value })}
      />
      <AlignField
        label="Alignment"
        value={properties.textAlign}
        isClearable
        helpText={helpFor("textAlign")}
        onCommit={(value) => commit({ textAlign: value })}
      />
      {/*
        Typography group. Letter spacing, line height and letter case are
        block-level, so they set every heading and paragraph in the block;
        empty fields fall back to the renderer defaults. Font size is a
        span mark: the selected text while editing, else the whole block
        (see text-font-size.ts).
      */}
      <div className="space-y-2">
        <PanelSectionHeading as="p">Typography</PanelSectionHeading>
        <div className="grid grid-cols-2 gap-2">
          <FontSizeField block={block} />
          <NumberField
            label="Letter spacing"
            value={properties.letterSpacing}
            isClearable
            min={TEXT_LETTER_SPACING_RANGE.min}
            max={TEXT_LETTER_SPACING_RANGE.max}
            step={0.5}
            unit="px"
            placeholder="0"
            helpText={helpFor("letterSpacing")}
            onCommit={(value) => commit({ letterSpacing: value })}
          />
          <NumberField
            label="Line height"
            value={properties.lineHeight}
            isClearable
            min={TEXT_LINE_HEIGHT_RANGE.min}
            max={TEXT_LINE_HEIGHT_RANGE.max}
            step={0.05}
            placeholder="Auto"
            helpText={helpFor("lineHeight")}
            onCommit={(value) => commit({ lineHeight: value })}
          />
        </div>
        <SelectField
          label="Letter case"
          value={properties.textTransform}
          options={TEXT_TRANSFORM_OPTIONS}
          isClearable
          helpText={helpFor("textTransform")}
          onCommit={(value) => commit({ textTransform: value })}
        />
        <HeadingFitField block={block} />
      </div>
      <PaddingFields blockType="text" properties={properties} resolvedPadding={resolved} onCommitPadding={commit} />
      <p className="text-xs text-muted-foreground">
        Edit the text content directly on the canvas.
      </p>
    </div>
  );
}

/*
  ---------------------------------------------------------------------------
  Link
  ---------------------------------------------------------------------------
*/

const LINK_UNDERLINE_OPTIONS: ReadonlyArray<{ value: "underlined" | "plain"; label: string }> = [
  { value: "underlined", label: "Underlined" },
  { value: "plain", label: "Plain" },
];

export function LinkPanel({ block }: { block: LinkBlock }) {
  const commit = useCommitBlockProperties(block.id);
  const globals = useResolvedGlobals();
  const { properties } = block;
  const helpFor = help("link");
  const isUnderlined = properties.isUnderlined ?? true;
  const resolved = resolveBlockStyles(globals, block);

  return (
    <div className="space-y-4 p-4">
      <TextField
        label="Text"
        value={properties.text}
        helpText={helpFor("text")}
        onCommit={(value) => commit({ text: value })}
      />
      <TextField
        label="Link"
        value={properties.href}
        placeholder="https://"
        helpText={helpFor("href")}
        onCommit={(value) => commit({ href: value })}
      />
      <ColorField
        label="Text color"
        value={properties.textColor}
        fallbackColor={globals.linkTextColor}
        isClearable
        helpText={helpFor("textColor")}
        onCommit={(value) => commit({ textColor: value })}
      />
      <SelectField
        label="Underline"
        value={isUnderlined ? "underlined" : "plain"}
        options={LINK_UNDERLINE_OPTIONS}
        helpText={helpFor("isUnderlined")}
        onCommit={(value) => {
          if (value !== undefined) {
            commit({ isUnderlined: value === "underlined" });
          }
        }}
      />
      <DropdownField
        label="Font"
        value={resolved.fontFamily}
        options={EMAIL_SAFE_FONT_OPTIONS}
        isFontPreview
        helpText={helpFor("fontFamily")}
        onCommit={(value) => commit({ fontFamily: value })}
      />
      <NumberField
        label="Font size (px)"
        value={properties.fontSize}
        isClearable
        min={1}
        placeholder="14"
        helpText={helpFor("fontSize")}
        onCommit={(value) => commit({ fontSize: value })}
      />
      <AlignField
        label="Alignment"
        value={properties.align}
        isClearable
        helpText={helpFor("align")}
        onCommit={(value) => commit({ align: value })}
      />
      <PaddingFields blockType="link" properties={properties} resolvedPadding={resolved} onCommitPadding={commit} />
    </div>
  );
}

/*
  ---------------------------------------------------------------------------
  Code
  ---------------------------------------------------------------------------
*/

const CODE_LANGUAGE_OPTIONS: ReadonlyArray<{ value: CodeBlockLanguage; label: string }> =
  CODE_BLOCK_LANGUAGES.map((language) => ({ value: language, label: language }));

const CODE_THEME_OPTIONS: ReadonlyArray<{ value: CodeBlockTheme; label: string }> = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const LINE_NUMBER_OPTIONS: ReadonlyArray<{ value: "shown" | "hidden"; label: string }> = [
  { value: "shown", label: "Shown" },
  { value: "hidden", label: "Hidden" },
];

export function CodePanel({ block }: { block: CodeBlock }) {
  const commit = useCommitBlockProperties(block.id);
  const globals = useResolvedGlobals();
  const { properties } = block;
  const helpFor = help("code");
  const shouldShowLineNumbers = properties.shouldShowLineNumbers ?? false;
  const resolved = resolveBlockStyles(globals, block);

  return (
    <div className="space-y-4 p-4">
      <TextareaField
        label="Code"
        value={properties.code}
        textareaClassName="font-mono text-xs"
        helpText={helpFor("code")}
        onCommit={(value) => commit({ code: value })}
      />
      <DropdownField
        label="Language"
        value={properties.language}
        options={CODE_LANGUAGE_OPTIONS}
        helpText={helpFor("language")}
        onCommit={(value) => commit({ language: value as CodeBlockLanguage })}
      />
      <SelectField
        label="Theme"
        value={properties.theme ?? "dark"}
        options={CODE_THEME_OPTIONS}
        helpText={helpFor("theme")}
        onCommit={(value) => {
          if (value !== undefined) {
            commit({ theme: value });
          }
        }}
      />
      <SelectField
        label="Line numbers"
        value={shouldShowLineNumbers ? "shown" : "hidden"}
        options={LINE_NUMBER_OPTIONS}
        helpText={helpFor("shouldShowLineNumbers")}
        onCommit={(value) => {
          if (value !== undefined) {
            commit({ shouldShowLineNumbers: value === "shown" });
          }
        }}
      />
      <PaddingFields blockType="code" properties={properties} resolvedPadding={resolved} onCommitPadding={commit} />
    </div>
  );
}

/*
  ---------------------------------------------------------------------------
  Spacer
  ---------------------------------------------------------------------------
*/

export function SpacerPanel({ block }: { block: SpacerBlock }) {
  const commit = useCommitBlockProperties(block.id);
  const { properties } = block;
  const helpFor = help("spacer");

  return (
    <div className="space-y-4 p-4">
      <NumberField
        label="Height (px)"
        value={properties.height}
        min={1}
        placeholder="24"
        helpText={helpFor("height")}
        onCommit={(value) => {
          if (value !== undefined) {
            commit({ height: value });
          }
        }}
      />
    </div>
  );
}
