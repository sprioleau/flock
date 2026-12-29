import { z } from "zod";

/*
  LAYERED ART is a picture stacked from shapes, photos and words that can
  tilt and overlap, which email HTML can't do. The list of layers is the
  editable source and the baked image is what an email shows. A person moves
  the layers in an editor and the agent sends the same list, so either can
  pick up where the other stopped. Nothing here is drawn by an image model.

  The app owns the renderer (apps/web/src/lib/graphics/layers). This file
  owns the vocabulary both sides share.
*/

export const LAYER_TYPES = ["shape", "text", "image"] as const;
export type LayerType = (typeof LAYER_TYPES)[number];

export const LAYER_SHAPES = ["box", "ellipse", "heart", "star", "burst", "arch", "dip", "wave", "tape", "arrow", "line"] as const;
export type LayerShape = (typeof LAYER_SHAPES)[number];

export const LAYER_SHADOWS = ["none", "soft", "lifted"] as const;
export type LayerShadow = (typeof LAYER_SHADOWS)[number];

export const LAYER_ALIGNMENTS = ["left", "center", "right"] as const;
export type LayerAlignment = (typeof LAYER_ALIGNMENTS)[number];

export const MAX_LAYERS = 40;
export const MAX_LAYER_TEXT_LENGTH = 400;
export const MAX_ART_WIDTH = 1200;
export const MAX_ART_HEIGHT = 2400;
export const MIN_ART_SIDE = 16;

const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Must be a hex color such as #1f1f1f");
const layerIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "Lowercase letters, numbers and dashes");

/*
  One layer as a person or an agent sends it. An id that is already in the
  picture changes that layer and keeps what is left out.
*/
export const layerPatchSchema = z.strictObject({
  id: layerIdSchema.describe("Short name, such as sign-text. An id already in the picture changes that layer."),
  type: z.enum(LAYER_TYPES).optional().describe("Needed for a new layer."),
  x: z.number().min(-2400).max(2400).optional().describe("Left edge before it tilts, in email pixels."),
  y: z.number().min(-2400).max(2400).optional().describe("Top edge before it tilts."),
  width: z.number().min(1).max(4800).optional(),
  height: z.number().min(1).max(4800).optional().describe("Leave out for text and to keep a photo's proportions."),
  rotation: z.number().min(-180).max(180).optional().describe("Degrees clockwise around the layer's center."),
  opacity: z.number().min(0).max(1).optional(),
  shadow: z.enum(LAYER_SHADOWS).optional(),
  isFlipped: z.boolean().optional().describe("Mirrors it left to right."),
  group: layerIdSchema.nullable().optional().describe("Layers with the same group move and tilt together."),
  shape: z.enum(LAYER_SHAPES).optional().describe("For a shape, or to cut a photo to that outline."),
  fill: z.union([colorSchema, z.literal("none")]).optional().describe("Shape or text color."),
  stroke: colorSchema.optional().describe("Outline color."),
  strokeWidth: z.number().min(0).max(40).optional(),
  isDashed: z.boolean().optional(),
  radius: z.number().min(0).max(600).optional().describe("Corner radius of a box or a photo."),
  src: z.string().max(4096).regex(/^https?:\/\/\S+$/, "Must be an image URL").optional().describe("Image layer: a library or document image URL."),
  text: z.string().min(1).max(MAX_LAYER_TEXT_LENGTH).optional().describe("Text layer: the words. Wraps at width; a line break starts a new line."),
  font: z.string().min(1).max(120).optional().describe("Google Fonts family. Defaults to the brand's."),
  weight: z.number().int().min(100).max(900).optional(),
  size: z.number().min(6).max(400).optional().describe("Text size in email pixels."),
  lineHeight: z.number().min(0.7).max(3).optional(),
  letterSpacing: z.number().min(-20).max(60).optional(),
  align: z.enum(LAYER_ALIGNMENTS).optional(),
});

export type LayerPatch = z.infer<typeof layerPatchSchema>;

export const layeredArtPatchSchema = z
  .strictObject({
    width: z.number().int().min(MIN_ART_SIDE).max(MAX_ART_WIDTH).optional().describe("Email pixels. 600 fills the email. The file is saved at twice this size."),
    height: z.number().int().min(MIN_ART_SIDE).max(MAX_ART_HEIGHT).optional(),
    background: z.union([colorSchema, z.literal("transparent")]).optional(),
    layers: z.array(layerPatchSchema).max(MAX_LAYERS).optional().describe("Back to front. New layers go on top."),
    removeLayerIds: z.array(layerIdSchema).max(MAX_LAYERS).optional(),
    tilts: z
      .array(z.strictObject({ group: layerIdSchema, degrees: z.number().min(-180).max(180) }))
      .max(MAX_LAYERS)
      .optional()
      .describe("Turns a whole group around its middle, so place a sign and its words level and tilt them here."),
  })
  .describe("Shapes, photos and words that tilt or overlap, baked into one picture. Free. Only for words that must tilt or overlap: level words stay live text.");

export type LayeredArtPatch = z.infer<typeof layeredArtPatchSchema>;
