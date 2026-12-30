import { z } from "zod";
import { dividerSpecSchema } from "../dividers/divider-spec";
import {
  buttonBlockIdSchema,
  codeBlockIdSchema,
  columnBlockIdSchema,
  dividerBlockIdSchema,
  imageBlockIdSchema,
  leafBlockIdSchema,
  linkBlockIdSchema,
  rootBlockIdSchema,
  rowBlockIdSchema,
  sectionBlockIdSchema,
  spacerBlockIdSchema,
  textBlockIdSchema,
} from "./ids";
import { globalStylesSchema, textAlignSchema } from "./globals";
import { textDocSchema } from "./text";

/*
  Block schemas — a Zod discriminated union on `type`.

  Base shape for every block: `{ id, type, parentId, childrenIds, properties }`.
  The flat map owns structure and ALL block-level styling; rich text lives
  only in `text.properties.text` (docs/decisions/text-block-model.md).

  Block vocabulary maps to React Email components:
    root → Container semantics · section → Section · row → Row ·
    column → Column · text → Heading/Text · button → Button ·
    image → Img · divider → Hr · link → Link · code → CodeBlock ·
    spacer → an email-safe fixed-height cell (no RE primitive)

  Nesting (also enforced structurally by the integrity checker):
    root > section > (row | leaf) · row > column > (row | leaf), at most
    MAX_NESTED_ROW_DEPTH rows on any path from a section

  Every property is an explicit named field with a `.describe()` — no loose
  style objects. Descriptions are the LLM's documentation.
*/

const padding = (side: string, around: string) =>
  z
    .number()
    .min(0)
    .optional()
    .describe(
      `Padding in pixels on the ${side} ${around}. Omit to let the renderer use globals.baseSpacing-derived defaults.`,
    );

const blockPaddingFields = (noun: string) => ({
  paddingTop: padding("top", `of this ${noun}`),
  paddingBottom: padding("bottom", `of this ${noun}`),
  paddingLeft: padding("left", `of this ${noun}`),
  paddingRight: padding("right", `of this ${noun}`),
});

/*
  Background images are deliberately a small, email-safe CSS surface. The
  importer can preserve the common photographic hero treatment without
  accepting arbitrary CSS, data URLs, or values that could escape an inline
  style declaration.
*/
export const BACKGROUND_IMAGE_URL_MAX_LENGTH = 2048;

export function isSafeBackgroundImageUrl(value: string): boolean {
  if (
    value.length === 0 ||
    value.length > BACKGROUND_IMAGE_URL_MAX_LENGTH ||
    /[\u0000-\u001f\u007f"'\\]/.test(value)
  ) {
    return false;
  }

  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export const backgroundImageUrlSchema = z
  .string()
  .min(1)
  .max(BACKGROUND_IMAGE_URL_MAX_LENGTH)
  .refine(isSafeBackgroundImageUrl, "Background image URL must be an absolute HTTP(S) URL.")
  .describe(
    "Absolute HTTP(S) URL of the background image. Data URLs, non-web protocols, and URLs longer than 2048 characters are rejected.",
  );

export const BACKGROUND_SIZES = ["auto", "cover", "contain"] as const;
export type BackgroundSize = (typeof BACKGROUND_SIZES)[number];
export const backgroundSizeSchema = z
  .enum(BACKGROUND_SIZES)
  .describe('Background image sizing: "auto", "cover", or "contain".');

export const BACKGROUND_POSITIONS = [
  "center",
  "top",
  "right",
  "bottom",
  "left",
  "top left",
  "top center",
  "top right",
  "center left",
  "center center",
  "center right",
  "bottom left",
  "bottom center",
  "bottom right",
] as const;
export type BackgroundPosition = (typeof BACKGROUND_POSITIONS)[number];
export const backgroundPositionSchema = z
  .enum(BACKGROUND_POSITIONS)
  .describe("Background image position using a bounded set of email-safe keyword pairs.");

export const BACKGROUND_REPEATS = ["no-repeat", "repeat", "repeat-x", "repeat-y"] as const;
export type BackgroundRepeat = (typeof BACKGROUND_REPEATS)[number];
export const backgroundRepeatSchema = z
  .enum(BACKGROUND_REPEATS)
  .describe('Background image repetition: "no-repeat", "repeat", "repeat-x", or "repeat-y".');

function backgroundImageFields() {
  return {
    backgroundImageUrl: backgroundImageUrlSchema.optional(),
    backgroundSize: backgroundSizeSchema.optional(),
    backgroundPosition: backgroundPositionSchema.optional(),
    backgroundRepeat: backgroundRepeatSchema.optional(),
  };
}

/*
  A translucent color laid between a section's background photo and its
  content, so type set over the photo stays legible. The color is strict hex
  because the renderer derives both a translucent rgba() layer and a solid
  fallback from it; the opacity is capped below 1 so the photo always shows
  through.
*/
export const BACKGROUND_OVERLAY_MAX_OPACITY = 0.85;

export const backgroundOverlaySchema = z
  .strictObject({
    color: z
      .string()
      .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "Overlay color must be a hex color such as #000000.")
      .describe(
        'Scrim color as hex ("#000000" or "#000"). Black darkens the photo for white type; white lightens it for dark type.',
      ),
    opacity: z
      .number()
      .min(0)
      .max(BACKGROUND_OVERLAY_MAX_OPACITY)
      .describe(
        "How strongly the scrim covers the photo, from 0 (invisible) to 0.85. 0.35 to 0.55 suits a headline over a busy photo.",
      ),
  })
  .describe(
    "Scrim over this section's background image. Set it whenever text sits on top of the photo (a headline over a hero image) so the text stays readable: a dark color with white text, or a light color with dark text. Where images are blocked or unsupported, the section shows the solid scrim color instead of the photo, so pick text that reads on that color. Ignored without backgroundImageUrl.",
  );

export type BackgroundOverlay = z.infer<typeof backgroundOverlaySchema>;

const emptyChildrenIds = (noun: string) =>
  z
    .array(z.never())
    .length(0)
    .describe(`Always empty — ${noun} blocks are leaves and cannot have children.`);

/*
  Border line styles blocks may use — the CSS keywords every mail client
  renders the same way, plus "none" as an explicit off switch that keeps the
  width/color values around.

  Deliberately excluded: `hidden` (a collapsed-table-only synonym for "none"),
  and `groove` / `ridge` / `inset` / `outset` (faux-3D borders that need a
  derived light/dark pair of the base color, which Word-engine Outlook does
  not compute — they degrade to a flat solid line there, so offering them
  would promise a look the medium cannot keep).
*/
export const BORDER_STYLES = ["solid", "dashed", "dotted", "double", "none"] as const;

export type BorderStyle = (typeof BORDER_STYLES)[number];

/*
  Image shapes. Every shape is CSS border-radius on the <img>, one radius per
  corner, so it needs no image processing and degrades to a plain rectangle
  in Word-engine Outlook, the same contract corner radius already keeps.
  (Polygons such as a hexagon or diamond would need clip-path or a baked
  transparent PNG; neither survives Gmail and Outlook, so they are not
  offered.)

  A shape is a preset, optionally turned a quarter at a time and optionally
  fine-tuned corner by corner:

  - `shape` names the preset. The first four are the original one-click
    cuts and render exactly as they always have:
    - "circle": 50% on every corner; a square image becomes a circle and any
      other aspect ratio an ellipse.
    - "pill": fully rounded ends.
    - "arch-top" / "arch-bottom": a half-circle across the top (or bottom)
      edge; the opposite corners keep the image's own corner radius.
    The rest are per-corner presets (see render/image-shape):
    - "leaf": top-left and bottom-right rounded, the other two square.
    - "leaf-mirrored": top-right and bottom-left rounded.
    - "tab": one large rounded corner (top-left), the rest square.
    - "drop": a teardrop, every corner fully round but the top-left.
    - "soft": every corner gently rounded, relative to the image's size.
  - `shapeRotation` turns the cut clockwise in quarter turns. It turns the
    mask, never the photo: the corners move round, and a shape that needs a
    proportion (an arch) swaps it (a portrait arch becomes a landscape one).
  - `shapeCorners` replaces the preset's corners with the user's own (the
    editor's sliders write it, and the preset then reads as "Custom"). The
    preset still decides the proportion.
*/
export const IMAGE_SHAPES = [
  "circle",
  "pill",
  "arch-top",
  "arch-bottom",
  "leaf",
  "leaf-mirrored",
  "tab",
  "drop",
  "soft",
] as const;

export type ImageShape = (typeof IMAGE_SHAPES)[number];

export const imageShapeSchema = z
  .enum(IMAGE_SHAPES)
  .describe(
    'Shape the image is cut to: "circle" (round; best on square images), "pill" (fully rounded ends), "arch-top" (half-circle top edge), "arch-bottom" (half-circle bottom edge), "leaf" (top-left and bottom-right corners rounded, the other two square), "leaf-mirrored" (top-right and bottom-left rounded), "tab" (one large rounded top-left corner), "drop" (teardrop: every corner fully round except a square top-left) or "soft" (all four corners gently rounded). Omit for a rectangle with the corner radius. Turn any shape with shapeRotation and fine-tune it with shapeCorners. On arches the other two corners keep the corner radius; every other shape ignores it. Circle and arches crop the image to the proportion they need (square, 4:5 portrait). Word-engine Outlook shows a plain rectangle.',
  );

export const IMAGE_SHAPE_ROTATIONS = [0, 90, 180, 270] as const;

export type ImageShapeRotation = (typeof IMAGE_SHAPE_ROTATIONS)[number];

/*
  A number (not a literal union) so every reader of the schema, the markup
  layer's attribute parser included, sees it as numeric.
*/
export const imageShapeRotationSchema = z
  .number()
  .int()
  .min(0)
  .max(270)
  .multipleOf(90)
  .describe(
    'Turns the shape clockwise in quarter turns: 0, 90, 180 or 270. Only the cut turns, never the photo: "leaf" at 90 is "leaf-mirrored", "tab" at 90 rounds the top-right corner, "arch-top" at 90 puts the arch on the right edge of a landscape crop. Omit (or 0) for the shape as named. Has no effect on circle, pill and soft, which look the same every way round.',
  );

const shapeCornerRoundnessSchema = z.number().int().min(0).max(100);

/*
  Each value is how round that corner is, 0 (square) to 100 (fully round:
  a radius of half the image's shorter side when its proportion is fixed,
  otherwise half its width). Relative, so a shape keeps its look at any
  image size.
*/
export const imageShapeCornersSchema = z
  .strictObject({
    topLeft: shapeCornerRoundnessSchema.describe("Top-left corner roundness, 0 (square) to 100 (fully round)."),
    topRight: shapeCornerRoundnessSchema.describe("Top-right corner roundness, 0 to 100."),
    bottomRight: shapeCornerRoundnessSchema.describe("Bottom-right corner roundness, 0 to 100."),
    bottomLeft: shapeCornerRoundnessSchema.describe("Bottom-left corner roundness, 0 to 100."),
  })
  .describe(
    "Custom roundness for each corner as shown (shapeRotation already applied), replacing the shape's own corners: 0 is square, 100 is fully round (a radius of half the image's shorter side when the shape or aspect fixes its proportion, otherwise half its width). Works with or without a shape; the shape still decides the crop proportion. Omit to use the shape's own corners.",
  );

export type ImageShapeCorners = z.infer<typeof imageShapeCornersSchema>;

/*
  A fixed proportion (width:height) an image is shown at, as a centred
  crop: how a grid or mosaic keeps its tiles even when the source photos
  differ. The same presets the image proxy crops to, so export and send can
  point the src at a cropped copy. A shape that needs its own proportion
  (circle, arches) wins over it, and a crop the user saved wins over both.
*/
export const IMAGE_ASPECTS = ["1:1", "4:5", "4:3", "3:2", "16:9"] as const;

export type ImageAspect = (typeof IMAGE_ASPECTS)[number];

export const imageAspectSchema = z
  .enum(IMAGE_ASPECTS)
  .describe(
    'Fixed proportion (width:height) the image is shown at, cropped around focalPoint: "1:1", "4:5", "4:3", "3:2" or "16:9". Omit to show the whole image at its own proportion.',
  );

/*
  Where every automatic crop of an image is centred (shape, aspect, fill
  row), as fractions of the whole image: the crop window is placed with
  this point at its centre, then slid back inside the image. Unset, crops
  default to x 0.5, y 0.3 (see render/focal-crop): a portrait cropped into
  a wider tile keeps its upper third, where people's heads are.
*/
export const imageFocalPointSchema = z
  .strictObject({
    x: z.number().min(0).max(1).describe("Horizontal position, 0 (left edge) to 1 (right edge)."),
    y: z.number().min(0).max(1).describe("Vertical position, 0 (top edge) to 1 (bottom edge)."),
  })
  .describe(
    "The point every automatic crop (shape, aspect, fillRow) keeps in view, as fractions of the whole image. Omit for the default: centred across, upper third down, which keeps people's heads in a portrait cropped into a wider tile.",
  );

export type ImageFocalPoint = z.infer<typeof imageFocalPointSchema>;

/*
  Bounds for a fill-row crop (width over height). The editor clamps what it
  measures to these, so an empty sibling or a very long one cannot ask for
  a hairline or a sliver.
*/
export const MIN_FILL_ROW_RATIO = 0.25;
export const MAX_FILL_ROW_RATIO = 4;

/*
  An image in a multi-column row that crops to the row's height. Only the
  editor can measure the row, so it writes `ratio` (the image's width over
  the tallest sibling column's height) whenever the row's content changes;
  export and send crop to that ratio around the focal point. Without a
  ratio, rendering estimates one from the copy beside the image
  (render/estimate-fill-row.ts) until the editor measures it.
*/
export const imageFillRowSchema = z
  .strictObject({
    ratio: z
      .number()
      .min(MIN_FILL_ROW_RATIO)
      .max(MAX_FILL_ROW_RATIO)
      .optional()
      .describe("Written by the editor when it measures the row; agents should leave it out."),
  })
  .describe(
    "Set to {} on an image inside a column of a multi-column row to crop it to the full height of the tallest neighbouring column (the sides are cropped, around focalPoint). The editor measures the row and stores the ratio; until then the ratio is estimated from the copy beside the image. Omit to show the image at its own height.",
  );

export type ImageFillRow = z.infer<typeof imageFillRowSchema>;

/*
  Crop record for an image. Email clients cannot crop (object-fit and
  negative margins are unreliable in Gmail and Outlook), so a crop is BAKED:
  the editor cuts a new file from `originalSrc` and stores it as the block's
  `src`. This record only lets the crop tool reopen on the full original with
  the same rectangle. The rectangle is in fractions (0 to 1) of the original
  image, so it survives the original being served at any size.

  `croppedSrc` is the file the crop produced. The record applies only while
  it still equals the block's `src`: anything that swaps the image (a new
  upload, an AI image, an agent edit) leaves a stale record that is simply
  ignored, so no other writer has to know about crops.
*/
const cropFractionSchema = z.number().min(0).max(1);

/*
  How an image was made from another one (a crop, type set into it, a
  recolor), so the tool that made it can run again from the source. The
  renderer never reads it: src already holds the finished file.
*/
const derivedFromParamValueSchema = z.union([z.string().max(500), z.number(), z.boolean()]);

export const imageDerivedFromSchema = z
  .strictObject({
    src: z.string().min(1).describe("The image this one was made from."),
    tool: z.string().min(1).max(60).describe("The name of the tool that made this image from src."),
    params: z
      .record(z.string().min(1).max(60), derivedFromParamValueSchema)
      .describe("The settings the tool used, so it can make the image again from src."),
  })
  .describe(
    "Provenance: the source image and the tool and settings that produced this block's src from it. Written by the tool that made the image; renderers ignore it.",
  );

export type ImageDerivedFrom = z.infer<typeof imageDerivedFromSchema>;

export const imageCropSchema = z
  .strictObject({
    originalSrc: z.string().min(1).describe("The uncropped image the crop was cut from."),
    croppedSrc: z.string().min(1).describe("The cropped file the crop produced; equals the block's src while the crop applies."),
    x: cropFractionSchema.describe("Left edge of the crop as a fraction of the original's width."),
    y: cropFractionSchema.describe("Top edge of the crop as a fraction of the original's height."),
    width: z.number().gt(0).max(1).describe("Crop width as a fraction of the original's width."),
    height: z.number().gt(0).max(1).describe("Crop height as a fraction of the original's height."),
  })
  .describe(
    "Written by the editor's crop tool; agents should leave it alone. src already holds the cropped file, so renderers ignore this field.",
  );

export type ImageCrop = z.infer<typeof imageCropSchema>;

export const borderStyleSchema = z
  .enum(BORDER_STYLES)
  .describe(
    'Border line style: "solid", "dashed", "dotted", "double", or "none" (no line drawn, whatever the width).',
  );

/*
  ---------------------------------------------------------------------------
  Box style: the fields every row and column shares
  ---------------------------------------------------------------------------

  A row or a column is a box: a table cell that can carry a fill, a border,
  corners, a shadow, a minimum height, padding and a badge. Layouts are
  built by composing boxes (a column can hold a row), never by special
  block types, so these fields describe the box itself and nothing about
  what it is used for. Every value renders as inline CSS on a table cell.
*/
const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const hexColorSchema = z.string().regex(HEX_COLOR_PATTERN, "Use a hex color such as #1a1a2e.");

/*
  Hex with an optional alpha pair, or rgb()/rgba() with numbers only, so a
  shadow color can be translucent without opening the inline style to
  arbitrary CSS.
*/
const SHADOW_COLOR_PATTERN =
  /^(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(?:,\s*[\d.]+%?\s*)?\))$/;

export const boxGradientSchema = z
  .strictObject({
    from: hexColorSchema.describe("Hex color the gradient starts with. Also painted as the solid fallback where gradients are not shown."),
    to: hexColorSchema.describe("Hex color the gradient ends with."),
    angle: z
      .number()
      .min(0)
      .max(360)
      .describe("Direction in degrees, as in CSS: 180 runs top to bottom, 90 left to right."),
  })
  .describe(
    "A two-color linear gradient filling the box. Clients without gradients (Outlook on Windows) show the solid backgroundColor, or `from` when no backgroundColor is set. A background image, when set, is shown instead of the gradient.",
  );

export type BoxGradient = z.infer<typeof boxGradientSchema>;

export const boxShadowSchema = z
  .strictObject({
    x: z.number().int().min(-40).max(40).describe("Horizontal offset in pixels; positive moves the shadow right."),
    y: z.number().int().min(-40).max(40).describe("Vertical offset in pixels; positive moves the shadow down."),
    blur: z.number().int().min(0).max(60).describe("Blur radius in pixels, 0 to 60."),
    color: z
      .string()
      .regex(SHADOW_COLOR_PATTERN, "Use a hex color (#00000033) or rgba(0,0,0,0.2).")
      .describe('Shadow color: hex, with an optional alpha pair ("#00000033"), or rgba(0,0,0,0.2).'),
  })
  .describe("A drop shadow around the box. Clients that ignore shadows show the box without one.");

export type BoxShadow = z.infer<typeof boxShadowSchema>;

export const BOX_BORDER_STYLES = ["solid", "dashed", "dotted"] as const;

export type BoxBorderStyle = (typeof BOX_BORDER_STYLES)[number];

export const BADGE_POSITIONS = [
  "top-left",
  "top-center",
  "top-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
] as const;

export type BadgePosition = (typeof BADGE_POSITIONS)[number];

export const BADGE_ATTACHMENTS = ["edge", "inside"] as const;

export type BadgeAttachment = (typeof BADGE_ATTACHMENTS)[number];

export const badgeSchema = z
  .strictObject({
    text: z.string().min(1).max(40).describe("The label, 1 to 40 characters."),
    position: z
      .enum(BADGE_POSITIONS)
      .describe("The edge and side of the box the label sits on: top-left, top-center, top-right, bottom-left, bottom-center or bottom-right."),
    attach: z
      .enum(BADGE_ATTACHMENTS)
      .optional()
      .describe(
        '"edge" sits flush on the box\'s edge, inside its border, with the outer corner following the box\'s corner radius. "inside" is a rounded pill set inside the box\'s padding, above or below the content. Renderer default: "edge".',
      ),
    fill: z
      .string()
      .min(1)
      .optional()
      .describe("Background color of the label. Defaults to the box's border color when it has a border, otherwise the heading text color."),
    textColor: z
      .string()
      .min(1)
      .optional()
      .describe("Text color of the label. Defaults to the content background color."),
    fontSize: z.number().int().min(10).max(20).optional().describe("Font size in pixels, 10 to 20. Renderer default: 12."),
    isBold: z.boolean().optional().describe("Bold label text. Renderer default: true."),
  })
  .describe(
    "A short label attached to one of the box's edges. The font is the email's paragraph font.",
  );

export type Badge = z.infer<typeof badgeSchema>;

function boxStyleFields(noun: "row" | "column") {
  return {
    backgroundColor: z
      .string()
      .min(1)
      .optional()
      .describe(`Background color filling this ${noun}, padding included. Omit for transparent (the container behind shows through).`),
    backgroundGradient: boxGradientSchema.optional(),
    borderSize: z
      .number()
      .int()
      .min(0)
      .max(20)
      .optional()
      .describe(`Width in pixels of the border around this ${noun}, 0 to 20. 0 or omitted draws none.`),
    borderColor: z
      .string()
      .min(1)
      .optional()
      .describe(`Color of this ${noun}'s border. The border is drawn only when borderSize is above 0 and this is set.`),
    borderStyle: z
      .enum(BOX_BORDER_STYLES)
      .optional()
      .describe('Line style of the border: "solid", "dashed" or "dotted". Renderer default: "solid".'),
    borderRadius: z
      .number()
      .int()
      .min(0)
      .max(999)
      .optional()
      .describe(`Corner radius of this ${noun} in pixels, 0 to 999. Outlook on Windows shows square corners.`),
    shadow: boxShadowSchema.optional(),
    minHeight: z
      .number()
      .int()
      .min(0)
      .max(800)
      .optional()
      .describe(`Minimum height of this ${noun} in pixels, 0 to 800. Content taller than this grows the ${noun}.`),
    badge: badgeSchema.optional(),
    ...backgroundImageFields(),
    ...blockPaddingFields(noun),
  };
}

/*
  The most rows on any path from a section down: section > row > column >
  row > column > row > column. Deeper nesting is rejected by the integrity
  checker (and so by every operation).
*/
export const MAX_NESTED_ROW_DEPTH = 3;

/*
  ---------------------------------------------------------------------------
  Containers
  ---------------------------------------------------------------------------
*/

/*
  The document root. Exactly one per document; id is literally "root".
*/
/*
  One web font the email loads: a font file (woff2, woff, ttf or otf) read
  through @font-face, or a stylesheet such as Google Fonts that declares
  its own faces.
*/
export const webFontSchema = z
  .strictObject({
    family: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$/, "A font family name: letters, digits, spaces, hyphens or underscores")
      .describe('The family name the font-family stacks use, e.g. "Inter".'),
    url: z
      .string()
      .url()
      .regex(/^https:\/\/[^\s'"()<>\\]+$/, "Web fonts load over https, from an address with no quotes, brackets or spaces")
      .describe("https address of the font file (.woff2, .woff, .ttf, .otf) or of a stylesheet that declares the faces (Google Fonts)."),
    weight: z
      .string()
      .regex(/^(?:normal|bold|[1-9]00)$/)
      .optional()
      .describe('For a font file: the weight it holds, "normal", "bold" or 100–900. Default "normal".'),
    style: z.enum(["normal", "italic"]).optional().describe('For a font file: "normal" or "italic". Default "normal".'),
  })
  .describe("A web font the email loads.");

export type WebFont = z.infer<typeof webFontSchema>;

export const rootBlockSchema = z
  .strictObject({
    id: rootBlockIdSchema,
    type: z.literal("root").describe("Block type discriminator."),
    parentId: z.null().describe("Always null — the root block has no parent."),
    childrenIds: z
      .array(sectionBlockIdSchema)
      .describe("Ordered ids of the document's top-level sections. Only sections may be direct children of the root."),
    properties: z
      .strictObject({
        globals: globalStylesSchema
          .optional()
          .describe(
            "Document-wide styles resolved beneath block-level overrides at render time. Omit for all renderer defaults.",
          ),
        webFonts: z
          .array(webFontSchema)
          .max(8)
          .optional()
          .describe(
            "Brand web fonts loaded in the email's head so the font-family stacks that name them render in clients that support web fonts (Apple Mail, iOS Mail, some Android clients). Every stack must still end in email-safe fallbacks, which Gmail and Outlook show instead. Omit for none.",
          ),
      })
      .describe("Root properties: the document-wide global styles and web fonts."),
  })
  .describe(
    'The document root. Carries global styles and the ordered list of sections. There is exactly one, with id "root".',
  );

export type RootBlock = z.infer<typeof rootBlockSchema>;

/*
  Theme-level surface roles a section can sit on. A role names an INTENT
  ("this is a tinted band") and the renderer resolves the actual colors from
  the document's globals, so a section keeps its role across theme changes and
  templates stay theme-native. See render/surface.ts for the derivation.
*/
export const SECTION_SURFACES = ["ground", "band", "inverse"] as const;
export type SectionSurface = (typeof SECTION_SURFACES)[number];

export const sectionSurfaceSchema = z
  .enum(SECTION_SURFACES)
  .describe(
    `The surface this section sits on, resolved from the theme: "ground" (the content background, same as omitting), "band" (a tinted brand band that clearly differs from the ground, for a deliberate break such as a pull quote or stats) or "inverse" (the deep brand color with light text, for one bold moment). Text, link and button colors are made readable on it automatically. Pick surfaces on purpose: one consistent ground, or a few purposeful bands, never alternating near-identical tints. An explicit innerBackgroundColor overrides the role's color.`,
  );

/*
  Vertical breathing-room roles for a section, scaled off globals.baseSpacing
  so they follow the theme's rhythm instead of hard-coding pixels.
*/
export const SECTION_SPACINGS = ["regular", "roomy", "spacious"] as const;
export type SectionSpacing = (typeof SECTION_SPACINGS)[number];

export const sectionSpacingSchema = z
  .enum(SECTION_SPACINGS)
  .describe(
    `Vertical padding role, scaled from the theme's base spacing: "regular" (the default), "roomy" (about twice the base above and below, for bands and quotes) or "spacious" (about five times, for tall hero sections). Explicit paddingTop/paddingBottom override it.`,
  );

/*
  A full-width horizontal band of the email. Maps to React Email Section.
*/
export const sectionBlockSchema = z
  .strictObject({
    id: sectionBlockIdSchema,
    type: z.literal("section").describe("Block type discriminator."),
    parentId: rootBlockIdSchema.describe('Sections always live directly under the root, so this is always "root".'),
    childrenIds: z
      .array(z.union([rowBlockIdSchema, leafBlockIdSchema]))
      .describe(
        "Ordered ids of this section's children: rows (for multi-column layout) and/or leaf blocks (text, button, image, divider, link, code, spacer), top to bottom.",
      ),
    properties: z
      .strictObject({
        innerBackgroundColor: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Background color of this section's content area. Omit to inherit globals.contentBackgroundColor (or the color of the section's surface role). Set, it overrides the surface role's color.",
          ),
        outerBackgroundColor: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Background color behind this section, outside the content area. Omit to inherit globals.emailBackgroundColor.",
          ),
        ...backgroundImageFields(),
        backgroundOverlay: backgroundOverlaySchema.optional(),
        surface: sectionSurfaceSchema.optional(),
        spacing: sectionSpacingSchema.optional(),
        ...blockPaddingFields("section"),
      })
      .describe("Section-level style overrides. Only set fields that differ from the globals."),
  })
  .describe(
    "A full-width horizontal band of the email (header, hero, footer, …). Maps to React Email's Section.",
  );

export type SectionBlock = z.infer<typeof sectionBlockSchema>;

/*
  A horizontal group of columns, in a section or nested in a column. Maps
  to React Email Row.
*/
export const rowBlockSchema = z
  .strictObject({
    id: rowBlockIdSchema,
    type: z.literal("row").describe("Block type discriminator."),
    parentId: z
      .union([sectionBlockIdSchema, columnBlockIdSchema])
      .describe("Id of the section or column this row belongs to."),
    childrenIds: z
      .array(columnBlockIdSchema)
      .describe("Ordered ids of this row's columns, left to right. Rows may only contain columns."),
    properties: z
      .strictObject({
        gap: z
          .number()
          .int()
          .min(0)
          .max(80)
          .optional()
          .describe(
            "Horizontal space in pixels between neighbouring columns, 0 to 80. Set, it replaces the automatic space between columns; omit for the default.",
          ),
        align: z
          .enum(["left", "center", "right"])
          .optional()
          .describe(
            'Where the columns sit as a group when they do not fill the row (columns with a fixed width or width "fit"): "left", "center" or "right". Omit to stretch the group across the row.',
          ),
        ...boxStyleFields("row"),
      })
      .describe("Row-level style overrides."),
  })
  .describe(
    `A horizontal group of side-by-side columns, inside a section or nested inside a column (at most ${MAX_NESTED_ROW_DEPTH} rows deep from a section). Maps to React Email's Row. Use only when content must sit side by side; single-column content goes directly in the section or column.`,
  );

export type RowBlock = z.infer<typeof rowBlockSchema>;

/*
  A vertical slice of a row holding leaf blocks and nested rows. Maps to
  React Email Column.
*/
export const columnBlockSchema = z
  .strictObject({
    id: columnBlockIdSchema,
    type: z.literal("column").describe("Block type discriminator."),
    parentId: rowBlockIdSchema.describe("Id of the row this column belongs to."),
    childrenIds: z
      .array(z.union([leafBlockIdSchema, rowBlockIdSchema]))
      .describe(
        "Ordered ids of this column's children, top to bottom: leaf blocks (text, button, image, divider, link, code, spacer) and nested rows. Columns may not contain sections.",
      ),
    properties: z
      .strictObject({
        widthPercent: z
          .number()
          .min(1)
          .max(100)
          .optional()
          .describe(
            "This column's share of the row width as a percentage (1–100). Omit on every column in a row for an equal split. Set widths in a row should sum to 100.",
          ),
        width: z
          .union([z.number().int().min(1).max(800), z.literal("fit")])
          .optional()
          .describe(
            'A fixed width in pixels (1 to 800), or "fit" to shrink the column to its content. Overrides widthPercent. On phones a stacking row still fills the width.',
          ),
        gap: z
          .number()
          .int()
          .min(0)
          .max(80)
          .optional()
          .describe("Vertical space in pixels between this column's children, 0 to 80. Omit for none."),
        verticalAlign: z
          .enum(["top", "middle", "bottom"])
          .optional()
          .describe(
            'Vertical alignment of this column\'s content relative to sibling columns: "top", "middle", or "bottom". Renderer default: "top".',
          ),
        ...boxStyleFields("column"),
      })
      .describe("Column-level style overrides."),
  })
  .describe("A vertical slice of a row. Maps to React Email's Column. Holds leaf blocks and nested rows.");

export type ColumnBlock = z.infer<typeof columnBlockSchema>;

/*
  ---------------------------------------------------------------------------
  Leaves
  ---------------------------------------------------------------------------
*/

/*
  Block-level typography for text blocks. These live on the block rather than
  as inline marks: like alignment and color they describe how the whole block
  is set (an uppercase eyebrow, a tight display headline), the rich-text doc
  stays content-only, and they render straight onto the heading and
  paragraph elements without extra spans.
*/
export const TEXT_LETTER_SPACING_RANGE = { min: -2, max: 20 } as const;
export const TEXT_LINE_HEIGHT_RANGE = { min: 0.8, max: 2.4 } as const;
export const TEXT_TRANSFORMS = ["uppercase", "none"] as const;
export type TextTransform = (typeof TEXT_TRANSFORMS)[number];

/*
  Rich text (mixed headings and paragraphs). Renders to Heading/Text.
*/
export const textBlockSchema = z
  .strictObject({
    id: textBlockIdSchema,
    type: z.literal("text").describe("Block type discriminator."),
    parentId: z
      .union([sectionBlockIdSchema, columnBlockIdSchema])
      .describe("Id of the section or column containing this text block."),
    childrenIds: emptyChildrenIds("text"),
    properties: z
      .strictObject({
        text: textDocSchema,
        textAlign: textAlignSchema
          .optional()
          .describe(
            "Overrides the heading/paragraph alignment globals for every node in this block. Omit to use the per-node-type globals.",
          ),
        textColor: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Overrides the heading/paragraph text-color globals for every node in this block. Omit to use the per-node-type globals.",
          ),
        backgroundColor: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Background color filling this text block's bounds, padding included — the callout/highlight treatment. Omit for transparent (the container background shows through).",
          ),
        letterSpacing: z
          .number()
          .min(TEXT_LETTER_SPACING_RANGE.min)
          .max(TEXT_LETTER_SPACING_RANGE.max)
          .optional()
          .describe(
            "Space between letters in pixels (-2 to 20) for every heading and paragraph in this block. Slightly tight (-1 to 0) for big display headlines; wide (2 to 6) for short uppercase eyebrows and labels. Omit for the font's normal spacing.",
          ),
        lineHeight: z
          .number()
          .min(TEXT_LINE_HEIGHT_RANGE.min)
          .max(TEXT_LINE_HEIGHT_RANGE.max)
          .optional()
          .describe(
            "Line height as a multiple of the font size (0.8 to 2.4) for every heading and paragraph in this block. About 1.0 to 1.15 for large headlines, 1.5 to 1.7 for body copy. Omit for the renderer defaults (1.3 on headings, 24px on 14px paragraphs).",
          ),
        textTransform: z
          .enum(TEXT_TRANSFORMS)
          .optional()
          .describe(
            '"uppercase" shows every letter in this block as a capital without changing the stored copy (eyebrows, labels, short headlines). "none" shows the copy as typed. Omit for "none".',
          ),
        ...blockPaddingFields("text block"),
      })
      .describe(
        "Text block properties. The rich-text doc holds content and inline marks only; alignment, color, and padding are block properties here.",
      ),
  })
  .describe(
    "A rich-text block whose doc may mix headings (levels 1–3) and paragraphs. Renders to React Email Heading/Text elements.",
  );

export type TextBlock = z.infer<typeof textBlockSchema>;

export const BUTTON_FONT_SIZE_RANGE = { min: 10, max: 40 } as const;

/*
  A call-to-action button. Maps to React Email Button.
*/
export const buttonBlockSchema = z
  .strictObject({
    id: buttonBlockIdSchema,
    type: z.literal("button").describe("Block type discriminator."),
    parentId: z
      .union([sectionBlockIdSchema, columnBlockIdSchema])
      .describe("Id of the section or column containing this button."),
    childrenIds: emptyChildrenIds("button"),
    properties: z
      .strictObject({
        label: z.string().min(1).describe("The visible button text. Plain text only — no rich text inside buttons."),
        href: z
          .string()
          .min(1)
          .describe("Destination when the button is clicked: an absolute URL, mailto: address, or merge tag."),
        backgroundColor: z
          .string()
          .min(1)
          .optional()
          .describe("Overrides globals.buttonBackgroundColor for this button only."),
        textColor: z
          .string()
          .min(1)
          .optional()
          .describe("Overrides globals.buttonTextColor for this button only."),
        borderRadius: z
          .number()
          .min(0)
          .optional()
          .describe("Overrides globals.buttonBorderRadius (pixels) for this button only."),
        borderSize: z
          .number()
          .min(0)
          .optional()
          .describe("Overrides globals.buttonBorderSize (pixels) for this button only."),
        borderColor: z
          .string()
          .min(1)
          .optional()
          .describe("Overrides globals.buttonBorderColor for this button only."),
        borderStyle: borderStyleSchema
          .optional()
          .describe(
            'Line style of the button border, drawn only when the border size is above 0. Renderer default: "solid".',
          ),
        horizontalPadding: z
          .number()
          .min(0)
          .optional()
          .describe(
            "Overrides globals.buttonHorizontalPadding: pixels inside the button, left and right of the label.",
          ),
        verticalPadding: z
          .number()
          .min(0)
          .optional()
          .describe(
            "Overrides globals.buttonVerticalPadding: pixels inside the button, above and below the label.",
          ),
        fontFamily: z
          .string()
          .min(1)
          .optional()
          .describe("Overrides globals.buttonFontFamily for this button only."),
        fontSize: z
          .number()
          .int()
          .min(BUTTON_FONT_SIZE_RANGE.min)
          .max(BUTTON_FONT_SIZE_RANGE.max)
          .optional()
          .describe(
            "Label size in pixels (10 to 40). Omit for the usual 16. Large rounded buttons usually want 18 to 22; match the reference when rebuilding a design.",
          ),
        fontWeight: z
          .union([z.literal(400), z.literal(500), z.literal(600), z.literal(700), z.literal(800)])
          .optional()
          .describe("Label weight: 400 (regular, the default), 500, 600, 700 (bold) or 800. Email-safe fonts only have 400 and 700."),
        letterSpacing: z
          .number()
          .min(TEXT_LETTER_SPACING_RANGE.min)
          .max(TEXT_LETTER_SPACING_RANGE.max)
          .optional()
          .describe("Space between the label's letters in pixels (-2 to 20). 1 to 2 suits an uppercase label. Omit for normal spacing."),
        backgroundGradient: boxGradientSchema.optional(),
        shadow: boxShadowSchema.optional(),
        align: textAlignSchema
          .optional()
          .describe(
            'Horizontal placement of the button within its container: "left", "center", or "right". Renderer default: "left".',
          ),
        isFullWidth: z
          .boolean()
          .optional()
          .describe(
            "true stretches the button across its column (less the block padding), the pill style many brands use for a main action. Omit or false for a button sized to its label.",
          ),
        ...blockPaddingFields("button block"),
      })
      .describe(
        "Button properties. label and href are required; style fields override the button globals for this button only.",
      ),
  })
  .describe("A call-to-action button. Maps to React Email's Button (a styled link).");

export type ButtonBlock = z.infer<typeof buttonBlockSchema>;

/*
  An image, optionally linked. Maps to React Email Img.
*/
export const imageBlockSchema = z
  .strictObject({
    id: imageBlockIdSchema,
    type: z.literal("image").describe("Block type discriminator."),
    parentId: z
      .union([sectionBlockIdSchema, columnBlockIdSchema])
      .describe("Id of the section or column containing this image."),
    childrenIds: emptyChildrenIds("image"),
    properties: z
      .strictObject({
        src: z
          .string()
          .min(1)
          .describe("Absolute URL of the image (https://…). Email clients cannot load relative or data: URLs reliably."),
        alt: z
          .string()
          .describe(
            "Alternative text for accessibility and blocked-image fallback. Use an empty string only for purely decorative images.",
          ),
        width: z
          .number()
          .positive()
          .optional()
          .describe(
            "Display width in pixels. Omit to render at natural width capped to the content width. Height scales to preserve aspect ratio.",
          ),
        href: z
          .string()
          .min(1)
          .optional()
          .describe("Makes the image a link to this absolute URL. Omit for a non-clickable image."),
        align: textAlignSchema
          .optional()
          .describe(
            'Horizontal placement of the image within its container: "left", "center", or "right". Renderer default: "center".',
          ),
        backgroundColor: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Background color filling this image block's bounds around the image — visible through the block padding and wherever the image is narrower than the block. Omit for transparent (the container background shows through).",
          ),
        borderRadius: z
          .number()
          .min(0)
          .optional()
          .describe(
            "Corner radius of the image in pixels. Overrides globals.imageBorderRadius for this image only. Word-engine Outlook squares rounded corners off (same limitation as button corners), so treat it as a progressive enhancement.",
          ),
        shape: imageShapeSchema.optional(),
        shapeRotation: imageShapeRotationSchema.optional(),
        shapeCorners: imageShapeCornersSchema.optional(),
        aspect: imageAspectSchema.optional(),
        naturalSize: z
          .object({ width: z.number().int().positive().max(20000), height: z.number().int().positive().max(20000) })
          .optional()
          .describe(
            "The picture's own size in pixels, when known. The email then holds the image's space while it loads and when a client blocks images. Cleared whenever src changes. Omit when unknown.",
          ),
        focalPoint: imageFocalPointSchema.optional(),
        fillRow: imageFillRowSchema.optional(),
        crop: imageCropSchema.optional(),
        derivedFrom: imageDerivedFromSchema.optional(),
        divider: dividerSpecSchema.optional(),
        borderWidth: z
          .number()
          .min(0)
          .optional()
          .describe("Border width around the image in pixels. Renderer default: 0 (no border)."),
        borderStyle: borderStyleSchema
          .optional()
          .describe(
            'Line style of the image border, drawn only when the border width is above 0. Renderer default: "solid".',
          ),
        borderColor: z
          .string()
          .min(1)
          .optional()
          .describe('Border color of the image. Renderer default: "#000000".'),
        role: z
          .literal("logo")
          .optional()
          .describe(
            'Semantic marker, not a visual property: "logo" tags this image as the brand logo. Brand propagation re-sources role-marked images to the brand kit\'s confirmed logo when the brand is applied or updated. Omit for regular images.',
          ),
        ...blockPaddingFields("image block"),
      })
      .describe("Image properties. src is required; alt is required (may be empty for decorative images)."),
  })
  .describe("An image, optionally wrapped in a link. Maps to React Email's Img.");

export type ImageBlock = z.infer<typeof imageBlockSchema>;

/*
  A horizontal rule. Maps to React Email Hr.
*/
export const dividerBlockSchema = z
  .strictObject({
    id: dividerBlockIdSchema,
    type: z.literal("divider").describe("Block type discriminator."),
    parentId: z
      .union([sectionBlockIdSchema, columnBlockIdSchema])
      .describe("Id of the section or column containing this divider."),
    childrenIds: emptyChildrenIds("divider"),
    properties: z
      .strictObject({
        color: z
          .string()
          .min(1)
          .optional()
          .describe("Overrides globals.dividerColor for this divider only."),
        thickness: z
          .number()
          .positive()
          .optional()
          .describe("Line thickness in pixels. Renderer default: 1."),
        ...blockPaddingFields("divider block"),
      })
      .describe("Divider properties."),
  })
  .describe("A horizontal separator line. Maps to React Email's Hr.");

export type DividerBlock = z.infer<typeof dividerBlockSchema>;

/*
  Languages the code block can highlight — a curated, developer-recognizable
  subset of React Email's Prism languages, kept small so agent-facing tool
  schemas stay readable.
*/
export const CODE_BLOCK_LANGUAGES = [
  "bash",
  "c",
  "cpp",
  "csharp",
  "css",
  "diff",
  "go",
  "graphql",
  "html",
  "java",
  "javascript",
  "json",
  "jsx",
  "kotlin",
  "markdown",
  "php",
  "python",
  "ruby",
  "rust",
  "sql",
  "swift",
  "tsx",
  "typescript",
  "yaml",
] as const;

export type CodeBlockLanguage = (typeof CODE_BLOCK_LANGUAGES)[number];

/*
  Color scheme names for the code block, mapped to Prism themes by the renderer.
*/
export const CODE_BLOCK_THEMES = ["light", "dark"] as const;

export type CodeBlockTheme = (typeof CODE_BLOCK_THEMES)[number];

/*
  A standalone styled hyperlink. Maps to React Email Link.
*/
export const linkBlockSchema = z
  .strictObject({
    id: linkBlockIdSchema,
    type: z.literal("link").describe("Block type discriminator."),
    parentId: z
      .union([sectionBlockIdSchema, columnBlockIdSchema])
      .describe("Id of the section or column containing this link."),
    childrenIds: emptyChildrenIds("link"),
    properties: z
      .strictObject({
        text: z.string().min(1).describe("The visible link text. Plain text only."),
        href: z
          .string()
          .min(1)
          .describe("Destination when the link is clicked: an absolute URL, mailto: address, or merge tag."),
        textColor: z
          .string()
          .min(1)
          .optional()
          .describe("Overrides globals.linkTextColor for this link only."),
        fontFamily: z
          .string()
          .min(1)
          .optional()
          .describe("Overrides globals.paragraphFontFamily for this link only."),
        fontSize: z
          .number()
          .positive()
          .optional()
          .describe("Font size in pixels. Renderer default: 14."),
        isUnderlined: z
          .boolean()
          .optional()
          .describe("Whether the link text is underlined. Renderer default: true."),
        align: textAlignSchema
          .optional()
          .describe(
            'Horizontal placement of the link within its container: "left", "center", or "right". Renderer default: "left".',
          ),
        ...blockPaddingFields("link block"),
      })
      .describe(
        "Link properties. text and href are required; style fields override the link/paragraph globals for this link only.",
      ),
  })
  .describe(
    "A standalone styled hyperlink on its own line (e.g. \"View in browser\", \"Unsubscribe\"). Maps to React Email's Link. For a link inside flowing prose, use a link mark in a text block; for a prominent call to action, use a button.",
  );

export type LinkBlock = z.infer<typeof linkBlockSchema>;

/*
  A syntax-highlighted code snippet. Maps to React Email CodeBlock.
*/
export const codeBlockSchema = z
  .strictObject({
    id: codeBlockIdSchema,
    type: z.literal("code").describe("Block type discriminator."),
    parentId: z
      .union([sectionBlockIdSchema, columnBlockIdSchema])
      .describe("Id of the section or column containing this code block."),
    childrenIds: emptyChildrenIds("code"),
    properties: z
      .strictObject({
        code: z
          .string()
          .min(1)
          .describe("The source code to display, verbatim (newlines preserved)."),
        language: z
          .enum(CODE_BLOCK_LANGUAGES)
          .describe("Language for syntax highlighting."),
        theme: z
          .enum(CODE_BLOCK_THEMES)
          .optional()
          .describe(
            'Color scheme of the snippet: "light" or "dark". The renderer maps each to a matching Prism theme with inline, email-safe styles. Renderer default: "dark".',
          ),
        shouldShowLineNumbers: z
          .boolean()
          .optional()
          .describe("Whether to show line numbers in the gutter. Renderer default: false."),
        ...blockPaddingFields("code block"),
      })
      .describe("Code block properties. code and language are required."),
  })
  .describe(
    "A syntax-highlighted code snippet rendered with inline, email-safe styles. Maps to React Email's CodeBlock.",
  );

export type CodeBlock = z.infer<typeof codeBlockSchema>;

/*
  Fixed vertical whitespace. Rendered as an email-safe fixed-height cell.
*/
export const spacerBlockSchema = z
  .strictObject({
    id: spacerBlockIdSchema,
    type: z.literal("spacer").describe("Block type discriminator."),
    parentId: z
      .union([sectionBlockIdSchema, columnBlockIdSchema])
      .describe("Id of the section or column containing this spacer."),
    childrenIds: emptyChildrenIds("spacer"),
    properties: z
      .strictObject({
        height: z
          .number()
          .positive()
          .describe("Height of the gap in pixels."),
      })
      .describe("Spacer properties: just the gap height. Spacers are transparent — the container background shows through."),
  })
  .describe(
    "Fixed vertical whitespace between blocks. React Email has no Spacer primitive, so this renders as the email-safe idiom: a fixed-height table cell. Use it for explicit vertical rhythm beyond the padding-based defaults.",
  );

export type SpacerBlock = z.infer<typeof spacerBlockSchema>;

/*
  ---------------------------------------------------------------------------
  Union
  ---------------------------------------------------------------------------
*/

/*
  Any block — discriminated union on `type`.
*/
export const blockSchema = z
  .discriminatedUnion("type", [
    rootBlockSchema,
    sectionBlockSchema,
    rowBlockSchema,
    columnBlockSchema,
    textBlockSchema,
    buttonBlockSchema,
    imageBlockSchema,
    dividerBlockSchema,
    linkBlockSchema,
    codeBlockSchema,
    spacerBlockSchema,
  ])
  .describe("Any block in the email document, discriminated by its type field.");

export type Block = z.infer<typeof blockSchema>;

/*
  Any container block (may have children).
*/
export type ContainerBlock = RootBlock | SectionBlock | RowBlock | ColumnBlock;

/*
  Any leaf block (never has children).
*/
export type LeafBlock =
  | TextBlock
  | ButtonBlock
  | ImageBlock
  | DividerBlock
  | LinkBlock
  | CodeBlock
  | SpacerBlock;
