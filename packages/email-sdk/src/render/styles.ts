import type { CSSProperties } from "react";
import type {
  BackgroundOverlay,
  Badge,
  BadgeAttachment,
  BadgePosition,
  BoxBorderStyle,
  BoxGradient,
  BoxShadow,
  BackgroundPosition,
  BackgroundRepeat,
  BackgroundSize,
  Block,
  BorderStyle,
  ButtonBlock,
  CodeBlock,
  ColumnBlock,
  DividerBlock,
  ImageBlock,
  ImageShape,
  LinkBlock,
  RootBlock,
  RowBlock,
  SectionBlock,
  SectionSpacing,
  SpacerBlock,
  TextBlock,
  TextTransform,
} from "../schema/blocks";
import { isSafeBackgroundImageUrl } from "../schema/blocks";
import type { EmailTreeNode } from "../store/tree";
import { formatCornerRadiiCss, getIsOriginalShapeCut, resolveImageShapeRadiiPx } from "./image-shape";
import { isGutterColumn } from "./mobile";
import {
  DEFAULT_GLOBAL_STYLES,
  type GlobalStyles,
  type TextAlign,
} from "../schema/globals";
import type { BlockType } from "../schema/ids";
import { resolveSurfaceBackgroundColor } from "./surface";

/*
  Style resolution — the renderer's single source of final, fully-defaulted
  style values. Pure and framework-free so it is unit-testable and reusable
  by the Phase 2 editing canvas.

  Precedence, lowest to highest:

    1. DEFAULT_GLOBAL_STYLES        (the renderer contract in schema/globals)
    2. root.properties.globals      (the document-wide theme)
    3. block-level property overrides

  Sections additionally chain their backgrounds off the canvas globals:
  innerBackgroundColor ← surface role color ← globals.contentBackgroundColor
  and outerBackgroundColor ← globals.emailBackgroundColor, unless overridden.
  A section's `spacing` role scales its default top/bottom padding.

  Padding defaults derive from globals.baseSpacing:
    section — left/right = baseSpacing, top = 1.5 x baseSpacing, bottom =
              0.5 x baseSpacing (plus the last leaf's own bottom padding,
              which closes the section symmetrically)
    leaves  — bottom = baseSpacing (the "space between blocks"), others 0
    rows/columns — 0, except the gutter: neighbouring columns of a row sit
              baseSpacing apart (see resolveColumnStylesInRow)
*/

/*
  ---------------------------------------------------------------------------
  Resolved style shapes
  ---------------------------------------------------------------------------
*/

/*
  Fully-defaulted box padding, in pixels.
*/
export interface ResolvedPadding {
  paddingTop: number;
  paddingBottom: number;
  paddingLeft: number;
  paddingRight: number;
}

interface ResolvedBackgroundImageStyles {
  backgroundImageUrl: string | undefined;
  backgroundSize: BackgroundSize | undefined;
  backgroundPosition: BackgroundPosition | undefined;
  backgroundRepeat: BackgroundRepeat | undefined;
}

/*
  Convert the typed background-image fields to an inline CSS declaration. The
  runtime guard is intentional: callers can construct TypeScript values
  without parsing them through Zod, and an unsafe value must never reach CSS.
*/
export function backgroundImageStyle({
  backgroundImageUrl,
  backgroundSize,
  backgroundPosition,
  backgroundRepeat,
}: ResolvedBackgroundImageStyles): CSSProperties {
  if (backgroundImageUrl === undefined || !isSafeBackgroundImageUrl(backgroundImageUrl)) {
    return {};
  }

  const escapedUrl = backgroundImageUrl.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  return {
    backgroundImage: `url("${escapedUrl}")`,
    ...(backgroundSize === undefined ? {} : { backgroundSize }),
    ...(backgroundPosition === undefined ? {} : { backgroundPosition }),
    ...(backgroundRepeat === undefined ? {} : { backgroundRepeat }),
  };
}

export interface BackgroundOverlayColors {
  /*
    The scrim color at full strength, shown where the photo is not (images
    blocked, or a client without CSS background images).
  */
  solidColor: string;
  /*
    The scrim color at the overlay's opacity, painted over the photo.
  */
  translucentColor: string;
}

/*
  Derive the two colors a section scrim paints. Comma-separated rgba() is
  used because the space-separated form makes some webmail clients drop the
  whole style attribute. Returns undefined for anything that is not hex, so a
  value that skipped Zod never reaches CSS.
*/
export function backgroundOverlayColors(overlay: BackgroundOverlay): BackgroundOverlayColors | undefined {
  const match = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(overlay.color);
  if (match === null || !Number.isFinite(overlay.opacity)) {
    return undefined;
  }
  const digits = match[1]!;
  const hex = (digits.length === 3 ? [...digits].map((digit) => digit + digit).join("") : digits).toLowerCase();
  const [red, green, blue] = [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
  const alpha = Math.round(Math.min(Math.max(overlay.opacity, 0), 1) * 100) / 100;
  return {
    solidColor: `#${hex}`,
    translucentColor: `rgba(${red},${green},${blue},${alpha})`,
  };
}

/*
  Canvas-level values the root traversal needs.
*/
export interface ResolvedRootStyles {
  emailBackgroundColor: string;
  contentBackgroundColor: string;
  contentWidth: number;
  baseSpacing: number;
}

export interface ResolvedSectionStyles extends ResolvedPadding {
  /*
    Background of the section's centered content area.
  */
  innerBackgroundColor: string;
  /*
    Background of the full-width band behind the content area.
  */
  outerBackgroundColor: string;
  /*
    Width of the centered content area, from globals.contentWidth.
  */
  contentWidth: number;
  backgroundImageUrl: string | undefined;
  backgroundSize: BackgroundSize | undefined;
  backgroundPosition: BackgroundPosition | undefined;
  backgroundRepeat: BackgroundRepeat | undefined;
  /*
    The scrim over the background photo. Undefined unless the section has
    both an overlay and a safe background image: a scrim with no photo under
    it would only recolor the section, which the background color already does.
  */
  backgroundOverlay: BackgroundOverlay | undefined;
}

/*
  A badge with every default filled in.
*/
export interface ResolvedBadge {
  text: string;
  position: BadgePosition;
  attach: BadgeAttachment;
  fill: string;
  textColor: string;
  fontSize: number;
  isBold: boolean;
  /*
    Badges are set in the email's paragraph font.
  */
  fontFamily: string;
}

/*
  The box style rows and columns share (see boxStyleFields in the schema).
*/
export interface ResolvedBoxStyles extends ResolvedPadding, ResolvedBackgroundImageStyles {
  /*
    Undefined means transparent. With a gradient and no color of its own,
    this is the gradient's first color: the solid fallback.
  */
  backgroundColor: string | undefined;
  backgroundGradient: BoxGradient | undefined;
  borderRadius: number | undefined;
  borderSize: number | undefined;
  borderColor: string | undefined;
  borderStyle: BoxBorderStyle;
  shadow: BoxShadow | undefined;
  minHeight: number | undefined;
  badge: ResolvedBadge | undefined;
}

export interface ResolvedRowStyles extends ResolvedBoxStyles {
  /*
    Pixels between neighbouring columns. Undefined means the automatic
    gutter (see resolveColumnStylesInRow).
  */
  gap: number | undefined;
  /*
    Where the columns sit as a group. Undefined stretches them across.
  */
  align: "left" | "center" | "right" | undefined;
}

export interface ResolvedColumnStyles extends ResolvedBoxStyles {
  /*
    Undefined means "share the row equally with sibling columns".
  */
  widthPercent: number | undefined;
  /*
    Fixed pixels or "fit"; wins over widthPercent.
  */
  width: number | "fit" | undefined;
  /*
    Pixels between the column's children. Undefined means none.
  */
  gap: number | undefined;
  verticalAlign: "top" | "middle" | "bottom";
}

/*
  Is a border drawn around this box?
*/
export function getHasBoxBorder({ borderSize, borderColor }: { borderSize?: number; borderColor?: string }): boolean {
  return borderSize !== undefined && borderSize > 0 && borderColor !== undefined;
}

/*
  Inline CSS for a box's surface: fill, corners, border, background image or
  gradient, shadow and minimum height. Only set fields are emitted, so an
  unstyled box adds nothing. Padding is left to the caller, which puts it on
  this cell or, when a badge sits on the edge, on an inner one.
*/
export function boxSurfaceStyle(box: ResolvedBoxStyles): CSSProperties {
  const imageStyle = backgroundImageStyle(box);
  const hasImage = imageStyle.backgroundImage !== undefined;
  const { backgroundGradient: gradient, shadow } = box;
  return {
    ...(box.backgroundColor === undefined ? {} : { backgroundColor: box.backgroundColor }),
    ...(box.borderRadius !== undefined && box.borderRadius > 0 ? { borderRadius: `${box.borderRadius}px` } : {}),
    ...(getHasBoxBorder(box) ? { border: `${box.borderSize}px ${box.borderStyle} ${box.borderColor}` } : {}),
    ...imageStyle,
    ...(gradient === undefined || hasImage
      ? {}
      : { backgroundImage: `linear-gradient(${gradient.angle}deg, ${gradient.from}, ${gradient.to})` }),
    ...(shadow === undefined ? {} : { boxShadow: `${shadow.x}px ${shadow.y}px ${shadow.blur}px ${shadow.color}` }),
    ...(box.minHeight === undefined ? {} : { height: `${box.minHeight}px` }),
  };
}

/*
  Resolved styles for one rich-text node scope (a heading level or paragraph).
*/
export interface ResolvedTextNodeStyles {
  fontFamily: string;
  textColor: string;
  textAlign: TextAlign;
}

export interface ResolvedTextStyles extends ResolvedPadding {
  heading1: ResolvedTextNodeStyles;
  heading2: ResolvedTextNodeStyles;
  heading3: ResolvedTextNodeStyles;
  paragraph: ResolvedTextNodeStyles;
  linkTextColor: string;
  /*
    Undefined means transparent (the container background shows through).
  */
  backgroundColor: string | undefined;
  /*
    Block-level typography applied to every node. Each field is undefined
    when the block leaves it unset, so the renderer defaults stay untouched.
  */
  typography: ResolvedTextTypography;
}

export interface ResolvedTextTypography {
  /*
    Pixels between letters.
  */
  letterSpacing: number | undefined;
  /*
    Multiple of the font size; replaces the per-node default line height.
  */
  lineHeight: number | undefined;
  textTransform: TextTransform | undefined;
}

/*
  Inline CSS for a text block's typography, emitting only the fields the
  block sets.
*/
export function textTypographyStyle({ letterSpacing, lineHeight, textTransform }: ResolvedTextTypography): CSSProperties {
  return {
    ...(letterSpacing === undefined ? {} : { letterSpacing: `${letterSpacing}px` }),
    ...(lineHeight === undefined ? {} : { lineHeight: String(lineHeight) }),
    ...(textTransform === undefined ? {} : { textTransform }),
  };
}

export interface ResolvedButtonStyles extends ResolvedPadding {
  backgroundColor: string;
  textColor: string;
  borderRadius: number;
  borderSize: number;
  borderColor: string;
  borderStyle: BorderStyle;
  horizontalPadding: number;
  verticalPadding: number;
  fontFamily: string;
  align: TextAlign;
  isFullWidth: boolean;
  /*
    Each undefined when the button leaves it unset, so an untouched button
    renders exactly as it always has.
  */
  fontSize: number | undefined;
  fontWeight: number | undefined;
  letterSpacing: number | undefined;
  backgroundGradient: BoxGradient | undefined;
  shadow: BoxShadow | undefined;
}

export interface ResolvedImageStyles extends ResolvedPadding {
  align: TextAlign;
  /*
    Undefined means transparent (the container background shows through).
  */
  backgroundColor: string | undefined;
  borderRadius: number;
  /*
    The CSS border-radius the <img> carries, shape and corner radius combined.
    Undefined means square corners (nothing is emitted).
  */
  cornerRadiusCss: string | undefined;
  borderWidth: number;
  borderStyle: BorderStyle;
  borderColor: string;
}

export interface ResolvedDividerStyles extends ResolvedPadding {
  color: string;
  thickness: number;
}

export interface ResolvedLinkStyles extends ResolvedPadding {
  textColor: string;
  fontFamily: string;
  fontSize: number;
  isUnderlined: boolean;
  align: TextAlign;
}

export interface ResolvedCodeStyles extends ResolvedPadding {
  theme: "light" | "dark";
  shouldShowLineNumbers: boolean;
}

export interface ResolvedSpacerStyles {
  height: number;
}

/*
  Map from block type to its resolved-styles shape.
*/
export interface ResolvedStylesByBlockType {
  root: ResolvedRootStyles;
  section: ResolvedSectionStyles;
  row: ResolvedRowStyles;
  column: ResolvedColumnStyles;
  text: ResolvedTextStyles;
  button: ResolvedButtonStyles;
  image: ResolvedImageStyles;
  divider: ResolvedDividerStyles;
  link: ResolvedLinkStyles;
  code: ResolvedCodeStyles;
  spacer: ResolvedSpacerStyles;
}

/*
  Resolved styles for any block type.
*/
export type ResolvedBlockStyles = ResolvedStylesByBlockType[BlockType];

/*
  ---------------------------------------------------------------------------
  Resolution
  ---------------------------------------------------------------------------
*/

/*
  Layer the document globals over DEFAULT_GLOBAL_STYLES, ignoring undefined
  values, so every global field has a concrete value.
*/
export function resolveGlobalStyles(globals: GlobalStyles | undefined): Required<GlobalStyles> {
  const resolved: Required<GlobalStyles> = { ...DEFAULT_GLOBAL_STYLES };
  if (globals !== undefined) {
    for (const [key, value] of Object.entries(globals)) {
      if (value !== undefined) {
        (resolved as Record<string, unknown>)[key] = value;
      }
    }
  }
  return resolved;
}

interface PaddingOverrides {
  paddingTop?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  paddingRight?: number;
}

function resolvePadding(overrides: PaddingOverrides, defaults: ResolvedPadding): ResolvedPadding {
  return {
    paddingTop: overrides.paddingTop ?? defaults.paddingTop,
    paddingBottom: overrides.paddingBottom ?? defaults.paddingBottom,
    paddingLeft: overrides.paddingLeft ?? defaults.paddingLeft,
    paddingRight: overrides.paddingRight ?? defaults.paddingRight,
  };
}

/*
  Renderer default border line style wherever a block leaves it unset.
*/
const DEFAULT_BORDER_STYLE: BorderStyle = "solid";

/*
  Renderer default image border color. Images have no border-color global (the
  brand-level image knob is `imageBorderRadius`, the shape), so this mirrors
  the buttonBorderColor default: a visible line the moment a width is set.
*/
const DEFAULT_IMAGE_BORDER_COLOR = "#000000";

/*
  Leaf blocks default to baseSpacing below (the space between blocks).
*/
function leafPaddingDefaults(baseSpacing: number): ResolvedPadding {
  return { paddingTop: 0, paddingBottom: baseSpacing, paddingLeft: 0, paddingRight: 0 };
}

function resolveRootStyles(globals: Required<GlobalStyles>): ResolvedRootStyles {
  return {
    emailBackgroundColor: globals.emailBackgroundColor,
    contentBackgroundColor: globals.contentBackgroundColor,
    contentWidth: globals.contentWidth,
    baseSpacing: globals.baseSpacing,
  };
}

function resolveSectionStyles(
  globals: Required<GlobalStyles>,
  block: SectionBlock,
): ResolvedSectionStyles {
  const { properties } = block;
  return {
    innerBackgroundColor:
      properties.innerBackgroundColor ??
      resolveSurfaceBackgroundColor({ globals, surface: properties.surface }) ??
      globals.contentBackgroundColor,
    outerBackgroundColor: properties.outerBackgroundColor ?? globals.emailBackgroundColor,
    contentWidth: globals.contentWidth,
    backgroundImageUrl: properties.backgroundImageUrl,
    backgroundSize: properties.backgroundSize,
    backgroundPosition: properties.backgroundPosition,
    backgroundRepeat: properties.backgroundRepeat,
    backgroundOverlay:
      properties.backgroundImageUrl !== undefined && isSafeBackgroundImageUrl(properties.backgroundImageUrl)
        ? properties.backgroundOverlay
        : undefined,
    ...resolvePadding(properties, {
      ...resolveSectionSpacing({ baseSpacing: globals.baseSpacing, spacing: properties.spacing }),
      paddingLeft: globals.baseSpacing,
      paddingRight: globals.baseSpacing,
    }),
  };
}

/*
  Vertical padding for a section's spacing role, in multiples of baseSpacing.
  The bottom is one unit short of the top because the last leaf's own bottom
  padding (one unit) closes the section, so a role reads as equal space above
  and below the content.

  Every role adds SECTION_BREATHING_UNITS on each side (owner, calibration
  round 2: "give the email more breathing room"): a regular section reads as
  1.5 units above and below, two neighbours sit three units apart, and a
  picture flush with a section's edge still keeps two units from the text
  of the next one.
*/
const SECTION_BREATHING_UNITS = 0.5;

const SECTION_SPACING_UNITS: Record<SectionSpacing, number> = { regular: 1, roomy: 2, spacious: 5 };

function resolveSectionSpacing({
  baseSpacing,
  spacing,
}: {
  baseSpacing: number;
  spacing: SectionSpacing | undefined;
}): Pick<ResolvedPadding, "paddingTop" | "paddingBottom"> {
  const units = SECTION_SPACING_UNITS[spacing ?? "regular"];
  return {
    paddingTop: Math.round(baseSpacing * (units + SECTION_BREATHING_UNITS)),
    paddingBottom: Math.round(baseSpacing * (units - 1 + SECTION_BREATHING_UNITS)),
  };
}

interface BoxProperties {
  backgroundColor?: string;
  backgroundGradient?: BoxGradient;
  borderRadius?: number;
  borderSize?: number;
  borderColor?: string;
  borderStyle?: BoxBorderStyle;
  shadow?: BoxShadow;
  minHeight?: number;
  badge?: Badge;
  backgroundImageUrl?: string;
  backgroundSize?: BackgroundSize;
  backgroundPosition?: BackgroundPosition;
  backgroundRepeat?: BackgroundRepeat;
  paddingTop?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  paddingRight?: number;
}

const DEFAULT_BADGE_FONT_SIZE = 12;

function resolveBoxStyles(globals: Required<GlobalStyles>, properties: BoxProperties): ResolvedBoxStyles {
  const { badge } = properties;
  const hasBorder = getHasBoxBorder(properties);
  return {
    backgroundColor: properties.backgroundColor ?? properties.backgroundGradient?.from,
    backgroundGradient: properties.backgroundGradient,
    borderRadius: properties.borderRadius,
    borderSize: properties.borderSize,
    borderColor: properties.borderColor,
    borderStyle: properties.borderStyle ?? "solid",
    shadow: properties.shadow,
    minHeight: properties.minHeight,
    badge:
      badge === undefined
        ? undefined
        : {
            text: badge.text,
            position: badge.position,
            attach: badge.attach ?? "edge",
            fill: badge.fill ?? (hasBorder ? properties.borderColor! : globals.heading1TextColor),
            textColor: badge.textColor ?? globals.contentBackgroundColor,
            fontSize: badge.fontSize ?? DEFAULT_BADGE_FONT_SIZE,
            isBold: badge.isBold ?? true,
            fontFamily: globals.paragraphFontFamily,
          },
    backgroundImageUrl: properties.backgroundImageUrl,
    backgroundSize: properties.backgroundSize,
    backgroundPosition: properties.backgroundPosition,
    backgroundRepeat: properties.backgroundRepeat,
    ...resolvePadding(properties, {
      paddingTop: 0,
      paddingBottom: 0,
      paddingLeft: 0,
      paddingRight: 0,
    }),
  };
}

function resolveRowStyles(globals: Required<GlobalStyles>, block: RowBlock): ResolvedRowStyles {
  const { properties } = block;
  return {
    ...resolveBoxStyles(globals, properties),
    gap: properties.gap,
    align: properties.align,
  };
}

function resolveColumnStyles(globals: Required<GlobalStyles>, block: ColumnBlock): ResolvedColumnStyles {
  const { properties } = block;
  return {
    ...resolveBoxStyles(globals, properties),
    widthPercent: properties.widthPercent,
    width: properties.width,
    gap: properties.gap,
    verticalAlign: properties.verticalAlign ?? "top",
  };
}

function resolveTextStyles(globals: Required<GlobalStyles>, block: TextBlock): ResolvedTextStyles {
  const { textColor, textAlign } = block.properties;
  const nodeStyles = ({
    fontFamily,
    globalColor,
    globalAlign,
  }: {
    fontFamily: string;
    globalColor: string;
    globalAlign: TextAlign;
  }): ResolvedTextNodeStyles => ({
    fontFamily,
    /*
      Block-level textColor/textAlign override the per-node-type globals for
      EVERY node in this block.
    */
    textColor: textColor ?? globalColor,
    textAlign: textAlign ?? globalAlign,
  });
  return {
    heading1: nodeStyles({ fontFamily: globals.heading1FontFamily, globalColor: globals.heading1TextColor, globalAlign: globals.heading1TextAlign }),
    heading2: nodeStyles({ fontFamily: globals.heading2FontFamily, globalColor: globals.heading2TextColor, globalAlign: globals.heading2TextAlign }),
    heading3: nodeStyles({ fontFamily: globals.heading3FontFamily, globalColor: globals.heading3TextColor, globalAlign: globals.heading3TextAlign }),
    paragraph: nodeStyles({ fontFamily: globals.paragraphFontFamily, globalColor: globals.paragraphTextColor, globalAlign: globals.paragraphTextAlign }),
    linkTextColor: globals.linkTextColor,
    backgroundColor: block.properties.backgroundColor,
    typography: {
      letterSpacing: block.properties.letterSpacing,
      lineHeight: block.properties.lineHeight,
      textTransform: block.properties.textTransform,
    },
    ...resolvePadding(block.properties, leafPaddingDefaults(globals.baseSpacing)),
  };
}

function resolveButtonStyles(
  globals: Required<GlobalStyles>,
  block: ButtonBlock,
): ResolvedButtonStyles {
  const { properties } = block;
  return {
    backgroundColor: properties.backgroundColor ?? globals.buttonBackgroundColor,
    textColor: properties.textColor ?? globals.buttonTextColor,
    borderRadius: properties.borderRadius ?? globals.buttonBorderRadius,
    borderSize: properties.borderSize ?? globals.buttonBorderSize,
    borderColor: properties.borderColor ?? globals.buttonBorderColor,
    borderStyle: properties.borderStyle ?? DEFAULT_BORDER_STYLE,
    horizontalPadding: properties.horizontalPadding ?? globals.buttonHorizontalPadding,
    verticalPadding: properties.verticalPadding ?? globals.buttonVerticalPadding,
    fontFamily: properties.fontFamily ?? globals.buttonFontFamily,
    align: properties.align ?? "left",
    isFullWidth: properties.isFullWidth ?? false,
    fontSize: properties.fontSize,
    fontWeight: properties.fontWeight,
    letterSpacing: properties.letterSpacing,
    backgroundGradient: properties.backgroundGradient,
    shadow: properties.shadow,
    ...resolvePadding(properties, leafPaddingDefaults(globals.baseSpacing)),
  };
}

/*
  The optional look of a button's label and fill. Shared by the email's
  button view and the editor's inline label editor so both always match.
  A client without gradients or shadows shows the solid color.
*/
export function buttonAccentStyle(button: ResolvedButtonStyles): CSSProperties {
  const { fontSize, fontWeight, letterSpacing, backgroundGradient: gradient, shadow } = button;
  return {
    ...(fontSize === undefined ? {} : { fontSize: `${fontSize}px` }),
    ...(fontWeight === undefined ? {} : { fontWeight }),
    ...(letterSpacing === undefined ? {} : { letterSpacing: `${letterSpacing}px` }),
    ...(gradient === undefined
      ? {}
      : { backgroundImage: `linear-gradient(${gradient.angle}deg, ${gradient.from}, ${gradient.to})` }),
    ...(shadow === undefined ? {} : { boxShadow: `${shadow.x}px ${shadow.y}px ${shadow.blur}px ${shadow.color}` }),
  };
}

/*
  The <img>'s border-radius for a shape plus a corner radius.

  An arch is a half-circle edge: a radius of half the image's width on the two
  corners of that edge. The renderer does not know the natural width, so it
  uses the display width (or the content width) as a hint. That is safe both
  ways: CSS scales every corner down by the same factor when two radii on one
  edge add up to more than the edge, so an overestimate still lands on exactly
  half the real width. The trade is that the opposite corners shrink by the
  same factor, which only shows on images much narrower than the hint.
*/
export function resolveImageCornerRadiusCss({
  shape,
  cornerRadius,
  widthHint,
}: {
  shape: ImageShape | undefined;
  cornerRadius: number;
  widthHint: number;
}): string | undefined {
  const corner = `${Math.max(0, cornerRadius)}px`;
  const half = `${Math.max(1, Math.round(widthHint / 2))}px`;
  switch (shape) {
    case "circle":
      return "50%";
    case "pill":
      return "9999px";
    case "arch-top":
      return `${half} ${half} ${corner} ${corner}`;
    case "arch-bottom":
      return `${corner} ${corner} ${half} ${half}`;
    default:
      return cornerRadius > 0 ? corner : undefined;
  }
}

/*
  The <img>'s border-radius for any shape (see ./image-shape). The original
  one-click cuts keep their original markup; every other shape (a new
  preset, a turned one, fine-tuned corners) is four px radii worked out from
  the image's display width.
*/
export function resolveImageShapeCss({
  properties,
  cornerRadius,
  displayWidth,
}: {
  properties: ImageBlock["properties"];
  cornerRadius: number;
  displayWidth: number;
}): string | undefined {
  if (getIsOriginalShapeCut(properties)) {
    return resolveImageCornerRadiusCss({ shape: properties.shape, cornerRadius, widthHint: displayWidth });
  }
  const radii = resolveImageShapeRadiiPx({ properties, cornerRadius, displayWidth });
  return radii === null ? undefined : formatCornerRadiiCss(radii);
}

/*
  The width an image shows at when only the document's content width is
  known: its own width, capped at the content width. The renderer refines it
  with the width of the box the image sits in (ImageBlockView).
*/
export function getImageWidthHint(properties: ImageBlock["properties"], contentWidth: number): number {
  return Math.min(properties.width ?? contentWidth, contentWidth);
}

function resolveImageStyles(globals: Required<GlobalStyles>, block: ImageBlock): ResolvedImageStyles {
  const { properties } = block;
  return {
    align: properties.align ?? "center",
    backgroundColor: properties.backgroundColor,
    borderRadius: properties.borderRadius ?? globals.imageBorderRadius,
    cornerRadiusCss: resolveImageShapeCss({
      properties,
      cornerRadius: properties.borderRadius ?? globals.imageBorderRadius,
      displayWidth: getImageWidthHint(properties, globals.contentWidth),
    }),
    borderWidth: properties.borderWidth ?? 0,
    borderStyle: properties.borderStyle ?? DEFAULT_BORDER_STYLE,
    borderColor: properties.borderColor ?? DEFAULT_IMAGE_BORDER_COLOR,
    ...resolvePadding(properties, imagePaddingDefaults({ baseSpacing: globals.baseSpacing, properties })),
  };
}

/*
  An image that fills its row (`fillRow`) is the column: it runs from the
  top of the row to the bottom, so it drops the leaf's default space below
  (the 24px band under a split hero's photo the owner saw as "a white band
  at the bottom of the image block"). Padding set on the block itself still
  wins, and the fill measurement and the export estimate both read these
  resolved values, so the crop is cut for the taller image.
*/
function imagePaddingDefaults({
  baseSpacing,
  properties,
}: {
  baseSpacing: number;
  properties: ImageBlock["properties"];
}): ResolvedPadding {
  const defaults = leafPaddingDefaults(baseSpacing);
  return properties.fillRow === undefined ? defaults : { ...defaults, paddingBottom: 0 };
}

function resolveDividerStyles(
  globals: Required<GlobalStyles>,
  block: DividerBlock,
): ResolvedDividerStyles {
  return {
    color: block.properties.color ?? globals.dividerColor,
    thickness: block.properties.thickness ?? 1,
    ...resolvePadding(block.properties, leafPaddingDefaults(globals.baseSpacing)),
  };
}

/*
  Renderer default font size for standalone links (matches paragraph text).
*/
const DEFAULT_LINK_FONT_SIZE = 14;

function resolveLinkStyles(globals: Required<GlobalStyles>, block: LinkBlock): ResolvedLinkStyles {
  const { properties } = block;
  return {
    textColor: properties.textColor ?? globals.linkTextColor,
    fontFamily: properties.fontFamily ?? globals.paragraphFontFamily,
    fontSize: properties.fontSize ?? DEFAULT_LINK_FONT_SIZE,
    isUnderlined: properties.isUnderlined ?? true,
    align: properties.align ?? "left",
    ...resolvePadding(properties, leafPaddingDefaults(globals.baseSpacing)),
  };
}

function resolveCodeStyles(globals: Required<GlobalStyles>, block: CodeBlock): ResolvedCodeStyles {
  return {
    theme: block.properties.theme ?? "dark",
    shouldShowLineNumbers: block.properties.shouldShowLineNumbers ?? false,
    ...resolvePadding(block.properties, leafPaddingDefaults(globals.baseSpacing)),
  };
}

function resolveSpacerStyles(block: SpacerBlock): ResolvedSpacerStyles {
  return { height: block.properties.height };
}

function resolveAnyBlockStyles(
  globals: Required<GlobalStyles>,
  block: Block,
): ResolvedBlockStyles {
  switch (block.type) {
    case "root":
      return resolveRootStyles(globals);
    case "section":
      return resolveSectionStyles(globals, block);
    case "row":
      return resolveRowStyles(globals, block);
    case "column":
      return resolveColumnStyles(globals, block);
    case "text":
      return resolveTextStyles(globals, block);
    case "button":
      return resolveButtonStyles(globals, block);
    case "image":
      return resolveImageStyles(globals, block);
    case "divider":
      return resolveDividerStyles(globals, block);
    case "link":
      return resolveLinkStyles(globals, block);
    case "code":
      return resolveCodeStyles(globals, block);
    case "spacer":
      return resolveSpacerStyles(block);
  }
}

/*
  Resolve the final styles for one block:
  DEFAULT_GLOBAL_STYLES → `globals` (root.properties.globals) → block overrides.

  `globals` is the raw (possibly partial or absent) object from the document
  root; defaulting is handled here.
*/
export function resolveBlockStyles<TBlock extends Block>(
  globals: GlobalStyles | undefined,
  block: TBlock,
): ResolvedStylesByBlockType[TBlock["type"]] {
  return resolveAnyBlockStyles(resolveGlobalStyles(globals), block) as ResolvedStylesByBlockType[
    TBlock["type"]
  ];
}

/*
  Section styles that depend on the section above. Two neighbouring sections
  on the same band or inverse surface read as one band, and the section above
  already closes with its own bottom inset, so the continuing section starts
  flush. Without this the seam between them gets both insets and the shared
  band looks unevenly spaced. Only applies when neither section overrides its
  background color and the continuing one sets no explicit top padding.
*/
export function resolveSectionStylesInFlow({
  globals,
  section,
  previousSection,
}: {
  globals: GlobalStyles | undefined;
  section: SectionBlock;
  previousSection: SectionBlock | undefined;
}): ResolvedSectionStyles {
  const resolved = resolveSectionStyles(resolveGlobalStyles(globals), section);
  const surface = section.properties.surface;
  const isContinuedBand =
    previousSection !== undefined &&
    (surface === "band" || surface === "inverse") &&
    previousSection.properties.surface === surface &&
    section.properties.innerBackgroundColor === undefined &&
    previousSection.properties.innerBackgroundColor === undefined &&
    section.properties.paddingTop === undefined;
  return isContinuedBand ? { ...resolved, paddingTop: 0 } : resolved;
}

/*
  Column styles that depend on the row around them: the gutter. Two columns
  side by side with no padding put copy flush against the picture beside it,
  so neighbouring columns sit one theme base spacing apart (24px by
  default), split between the two cells that meet (half each in a pair, so a
  picture on the left and a picture on the right leave the same gap). The
  outer sides stay at 0, so the row still lines up with the section's edges.

  Only unset sides take the gutter: an explicit paddingLeft/paddingRight
  (0 included) is the author's own spacing. A row spaced by a spacer-only
  gutter column, or by its own `gap`, already has its space, so none of its
  columns take another.
  On phones a stacking row drops every column's side padding (see ./mobile),
  so the gutter never becomes a side inset there.
*/
export function resolveColumnStylesInRow({
  globals,
  row,
  column,
}: {
  globals: GlobalStyles | undefined;
  row: EmailTreeNode;
  column: ColumnBlock;
}): ResolvedColumnStyles {
  const resolved = resolveColumnStyles(resolveGlobalStyles(globals), column);
  const columns = row.children.filter((child) => child.block.type === "column");
  const index = columns.findIndex((child) => child.block.id === column.id);
  const hasOwnGap = row.block.type === "row" && row.block.properties.gap !== undefined;
  if (index === -1 || hasOwnGap || columns.some((child) => isGutterColumn(child))) {
    return resolved;
  }
  const gutter = resolveGlobalStyles(globals).baseSpacing;
  const { paddingLeft, paddingRight } = gutterPadding({ gutter, index, count: columns.length });
  return {
    ...resolved,
    paddingLeft: column.properties.paddingLeft ?? paddingLeft,
    paddingRight: column.properties.paddingRight ?? paddingRight,
  };
}

/*
  Split the gutters of a row of `count` columns so every gap is exactly
  `gutter` AND every column gives up the same width to them. Halving each gap
  would cost a middle column of three twice what the outer ones lose, so
  three equal photos would not come out equal: instead column i takes
  i/count of a gutter on its left and the rest of the gap on its right
  (two columns: 0 | half, half | 0; three: 0 | ⅔, ⅓ | ⅓, ⅔ | 0).
*/
function gutterPadding({
  gutter,
  index,
  count,
}: {
  gutter: number;
  index: number;
  count: number;
}): { paddingLeft: number; paddingRight: number } {
  return {
    paddingLeft: Math.round((index * gutter) / count),
    paddingRight: index === count - 1 ? 0 : gutter - Math.round(((index + 1) * gutter) / count),
  };
}

/*
  Cast-free convenience: root styles straight from a root block.
*/
export function resolveRootBlockStyles(root: RootBlock): ResolvedRootStyles {
  return resolveRootStyles(resolveGlobalStyles(root.properties.globals));
}
