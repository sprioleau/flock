import {
  generateBlockId,
  IMAGE_ASPECTS,
  type ImageAspect,
  ROOT_BLOCK_ID,
  type Block,
  type BlockType,
  type SectionBlock,
  type TextDoc,
} from "@flock/email-sdk";
import { z } from "zod";

/*
  Rebuild a module a brand shipped as image slices (headline, copy, photos
  and button all baked into JPGs) as a live section: the band's own color,
  the photos cut out of the slice with their frames, live copy set the way
  the slice set it and a real button. The agent reads the slice with its
  eyes (inspect_slices) and describes it here; the server crops the photos
  and art out of the slice, then this builds the blocks.
*/

export const EMAIL_WIDTH_PX = 600;
const SECTION_SIDE_PADDING_PX = 24;
const MAX_ITEMS = 12;

const hexSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Use a 6-digit hex color like #ffd60a.")
  .describe("A 6-digit hex color.");

const fraction = z.number().min(0).max(1);

export const sliceBoxSchema = z
  .strictObject({
    x: fraction.describe("Left edge as a fraction of the slice's width."),
    y: fraction.describe("Top edge as a fraction of the slice's height."),
    width: z.number().gt(0).max(1).describe("Width as a fraction of the slice's width."),
    height: z.number().gt(0).max(1).describe("Height as a fraction of the slice's height."),
  })
  .refine((box) => box.x + box.width <= 1.0001 && box.y + box.height <= 1.0001, "The box runs off the slice.")
  .describe("A rectangle inside one slice, in fractions (read them off the grid inspect_slices draws: lines every 0.1).");

export type SliceBox = z.infer<typeof sliceBoxSchema>;

const cutSchema = z.strictObject({
  sectionId: z.string().min(1).describe("The slice section the rectangle is in."),
  box: sliceBoxSchema,
  alt: z.string().min(1).max(300).describe("What the cut shows."),
});

const alignSchema = z.enum(["left", "center", "right"]);

const typeSchema = {
  color: hexSchema.optional(),
  fontFamily: z.string().min(1).max(200).optional().describe("A CSS font stack close to the slice's type, e.g. \"'Courier New', Courier, monospace\"."),
  fontSize: z.number().int().min(10).max(96).optional().describe("Size in px at 600px email width."),
  align: alignSchema.optional(),
  uppercase: z.boolean().optional(),
  letterSpacing: z.number().min(0).max(8).optional(),
};

export const moduleItemSchema = z.union([
  z
    .strictObject({
      photos: z.array(cutSchema).min(1).max(3).describe("1 to 3 photos side by side, cut out of the slices without their background."),
      radius: z.number().int().min(0).max(48).optional().describe("Corner rounding in px, as the slice shows it."),
      aspect: z
        .enum(IMAGE_ASPECTS)
        .optional()
        .describe("A fixed proportion every photo in the row is shown at, so photos dropped in later line up. Defaults to the one closest to the first cut when there are two or more."),
      borderColor: hexSchema.optional(),
      borderWidth: z.number().int().min(0).max(8).optional(),
    })
    .describe("A photo or a row of photos."),
  z
    .strictObject({
      art: cutSchema,
      widthPercent: z.number().int().min(10).max(100).optional().describe("Share of the email width, default 100."),
    })
    .describe("Hand-lettering, a doodle, a pattern strip or a logo lockup, kept as a cut-out image."),
  z
    .strictObject({ heading: z.string().trim().min(1).max(300), level: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(), ...typeSchema })
    .describe("A live headline."),
  z.strictObject({ text: z.string().trim().min(1).max(2000), ...typeSchema }).describe("Live body copy. A blank line starts a new paragraph."),
  z
    .strictObject({
      button: z.strictObject({
        label: z.string().trim().min(1).max(80),
        href: z.string().url().startsWith("https://").optional(),
        fill: hexSchema,
        textColor: hexSchema,
        borderColor: hexSchema.optional(),
        borderWidth: z.number().int().min(0).max(6).optional(),
        radius: z.number().int().min(0).max(999).optional().describe("999 for a pill."),
        fontFamily: z.string().min(1).max(200).optional(),
        align: alignSchema.optional(),
      }),
    })
    .describe("A live button styled like the slice's."),
  z.strictObject({ spacer: z.number().int().min(4).max(96).describe("Height in px.") }).describe("Vertical space."),
]);

export type ModuleItem = z.infer<typeof moduleItemSchema>;

export const moduleSpecSchema = z.strictObject({
  background: hexSchema.optional().describe("The band color. Leave out to use the color sampled from the slice edges."),
  items: z.array(moduleItemSchema).min(1).max(MAX_ITEMS).describe("Everything in the module, top to bottom."),
});

export type ModuleSpec = z.infer<typeof moduleSpecSchema>;

export interface CutKey {
  sectionId: string;
  box: SliceBox;
}

export function cutKey({ sectionId, box }: CutKey): string {
  const round = (value: number) => value.toFixed(4);
  return `${sectionId}|${round(box.x)}|${round(box.y)}|${round(box.width)}|${round(box.height)}`;
}

/*
  Every rectangle the spec cuts out of a slice, once each.
*/
export function listCuts(spec: ModuleSpec): CutKey[] {
  const cuts = new Map<string, CutKey>();
  for (const item of spec.items) {
    const pieces = "photos" in item ? item.photos : "art" in item ? [item.art] : [];
    for (const piece of pieces) {
      cuts.set(cutKey(piece), { sectionId: piece.sectionId, box: piece.box });
    }
  }
  return [...cuts.values()];
}

export interface CutImage {
  url: string;
  /*
    Natural height in px of the cut, for the row's shared proportion.
  */
  heightPx?: number;
  /*
    Natural width in px of the cut, so a cut never renders wider than it is.
  */
  widthPx: number;
}

interface TypeStyle {
  color?: string | undefined;
  fontFamily?: string | undefined;
  fontSize?: number | undefined;
}

function styledDoc({ text, heading, style }: { text: string; heading: 1 | 2 | 3 | null; style: TypeStyle }): TextDoc {
  const attrs = {
    ...(style.color === undefined ? {} : { color: style.color }),
    ...(style.fontFamily === undefined ? {} : { fontFamily: style.fontFamily }),
    ...(style.fontSize === undefined ? {} : { fontSize: `${style.fontSize}px` }),
  };
  const marks = Object.keys(attrs).length === 0 ? undefined : [{ type: "textStyle" as const, attrs }];
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return {
    type: "doc",
    content: paragraphs.map((paragraph) => {
      const content = paragraph.split("\n").flatMap((line, index) => [
        ...(index > 0 ? [{ type: "hardBreak" as const }] : []),
        { type: "text" as const, text: line, ...(marks === undefined ? {} : { marks }) },
      ]);
      return heading === null
        ? { type: "paragraph" as const, content }
        : { type: "heading" as const, attrs: { level: heading }, content };
    }),
  } as TextDoc;
}

export class ModuleBuildError extends Error {}

const ASPECT_RATIOS: Record<ImageAspect, number> = { "1:1": 1, "4:5": 4 / 5, "4:3": 4 / 3, "3:2": 3 / 2, "16:9": 16 / 9 };

/*
  The listed proportion closest to a cut's own, compared on a log scale so
  "a bit taller" and "a bit wider" weigh the same.
*/
export function nearestAspect(ratio: number): ImageAspect {
  const entries = Object.entries(ASPECT_RATIOS) as Array<[ImageAspect, number]>;
  return entries.reduce((best, entry) => (Math.abs(Math.log(entry[1] / ratio)) < Math.abs(Math.log(best[1] / ratio)) ? entry : best))[0];
}

/*
  The live section, as an addSection payload. `cuts` maps cutKey to the
  uploaded image for every rectangle listCuts returned.
*/
/*
  A cut that takes the slice's whole width: the slice showed it edge to edge.
*/
function isFullWidthCut(box: { x: number; width: number }): boolean {
  return box.x <= 0.01 && box.x + box.width >= 0.99;
}

export function buildModule({
  spec,
  background,
  cuts,
  random = Math.random,
}: {
  spec: ModuleSpec;
  background: string | null;
  cuts: ReadonlyMap<string, CutImage>;
  random?: () => number;
}): { section: SectionBlock; children: Block[] } {
  const used = new Set<string>();
  const allocate = (type: BlockType) => {
    for (;;) {
      const id = generateBlockId(type, random);
      if (!used.has(id)) {
        used.add(id);
        return id;
      }
    }
  };
  const sectionId = allocate("section");
  const children: Block[] = [];
  const top: string[] = [];
  const cutFor = (piece: CutKey) => {
    const cut = cuts.get(cutKey(piece));
    if (cut === undefined) {
      throw new ModuleBuildError(`No cut image for ${piece.sectionId}.`);
    }
    return cut;
  };
  const contentWidth = EMAIL_WIDTH_PX - SECTION_SIDE_PADDING_PX * 2;
  const edgeToEdgeIds = new Set<string>();

  for (const item of spec.items) {
    if ("photos" in item) {
      const border = {
        ...(item.radius === undefined ? {} : { borderRadius: item.radius }),
        ...(item.borderWidth === undefined || item.borderWidth === 0 || item.borderColor === undefined
          ? {}
          : { borderWidth: item.borderWidth, borderColor: item.borderColor, borderStyle: "solid" as const }),
      };
      const firstCut = cuts.get(cutKey(item.photos[0]!));
      const aspect =
        item.aspect ??
        (item.photos.length > 1 && firstCut?.heightPx !== undefined && firstCut.heightPx > 0 ? nearestAspect(firstCut.widthPx / firstCut.heightPx) : undefined);
      const imageBlock = ({ piece, parentId, slotWidth }: { piece: (typeof item.photos)[number]; parentId: string; slotWidth: number }): Block => {
        const cut = cutFor(piece);
        return {
          id: allocate("image"),
          type: "image",
          parentId,
          childrenIds: [],
          properties: { src: cut.url, alt: piece.alt, width: Math.round(Math.min(slotWidth, cut.widthPx)), align: "center", ...border, ...(aspect === undefined ? {} : { aspect }) },
        } as Block;
      };
      if (item.photos.length === 1) {
        const piece = item.photos[0]!;
        const isEdgeToEdge = isFullWidthCut(piece.box);
        const image = imageBlock({ piece, parentId: sectionId, slotWidth: isEdgeToEdge ? EMAIL_WIDTH_PX : contentWidth });
        if (isEdgeToEdge) {
          Object.assign(image.properties, { paddingTop: 0, paddingBottom: 0, paddingLeft: 0, paddingRight: 0 });
          edgeToEdgeIds.add(image.id);
        }
        children.push(image);
        top.push(image.id);
        continue;
      }
      const rowId = allocate("row");
      const columnIds: string[] = [];
      const widthPercent = Math.floor((100 / item.photos.length) * 100) / 100;
      const slotWidth = contentWidth / item.photos.length - 8;
      item.photos.forEach((piece, index) => {
        const columnId = allocate("column");
        const image = imageBlock({ piece, parentId: columnId, slotWidth });
        const percent = index === item.photos.length - 1 ? Math.round((100 - widthPercent * (item.photos.length - 1)) * 100) / 100 : widthPercent;
        children.push({ id: columnId, type: "column", parentId: rowId, childrenIds: [image.id], properties: { widthPercent: percent, paddingLeft: 4, paddingRight: 4 } } as Block, image);
        columnIds.push(columnId);
      });
      children.push({ id: rowId, type: "row", parentId: sectionId, childrenIds: columnIds, properties: {} } as Block);
      top.push(rowId);
    } else if ("art" in item) {
      const cut = cutFor(item.art);
      const width = Math.round(Math.min(EMAIL_WIDTH_PX * ((item.widthPercent ?? 100) / 100), cut.widthPx));
      const image = { id: allocate("image"), type: "image", parentId: sectionId, childrenIds: [], properties: { src: cut.url, alt: item.art.alt, width, align: "center" } } as Block;
      children.push(image);
      top.push(image.id);
    } else if ("heading" in item || "text" in item) {
      const isHeading = "heading" in item;
      const text = isHeading ? item.heading : item.text;
      const block = {
        id: allocate("text"),
        type: "text",
        parentId: sectionId,
        childrenIds: [],
        properties: {
          text: styledDoc({ text, heading: isHeading ? (item.level ?? 1) : null, style: item }),
          textAlign: item.align ?? "center",
          ...(item.uppercase === true ? { textTransform: "uppercase" } : {}),
          ...(item.letterSpacing === undefined ? {} : { letterSpacing: item.letterSpacing }),
          ...(item.color === undefined ? {} : { textColor: item.color }),
        },
      } as Block;
      children.push(block);
      top.push(block.id);
    } else if ("button" in item) {
      const { button } = item;
      const block = {
        id: allocate("button"),
        type: "button",
        parentId: sectionId,
        childrenIds: [],
        properties: {
          label: button.label,
          href: button.href ?? "https://example.com",
          backgroundColor: button.fill,
          textColor: button.textColor,
          align: button.align ?? "center",
          ...(button.radius === undefined ? {} : { borderRadius: button.radius }),
          ...(button.borderColor === undefined || (button.borderWidth ?? 2) === 0
            ? {}
            : { borderColor: button.borderColor, borderSize: button.borderWidth ?? 2, borderStyle: "solid" }),
          ...(button.fontFamily === undefined ? {} : { fontFamily: button.fontFamily }),
        },
      } as Block;
      children.push(block);
      top.push(block.id);
    } else {
      const block = { id: allocate("spacer"), type: "spacer", parentId: sectionId, childrenIds: [], properties: { height: item.spacer } } as Block;
      children.push(block);
      top.push(block.id);
    }
  }

  /*
    A photo the slice ran edge to edge stays edge to edge: the section drops
    its side margins and every other block takes them on itself.
  */
  const edgeToEdgePadding: Record<string, number> = {};
  if (edgeToEdgeIds.size > 0) {
    Object.assign(edgeToEdgePadding, { paddingLeft: 0, paddingRight: 0 });
    if (edgeToEdgeIds.has(top[0]!)) edgeToEdgePadding.paddingTop = 0;
    if (edgeToEdgeIds.has(top[top.length - 1]!)) edgeToEdgePadding.paddingBottom = 0;
    for (const block of children) {
      if (block.parentId === sectionId && !edgeToEdgeIds.has(block.id) && block.type !== "spacer") {
        Object.assign(block.properties, { paddingLeft: SECTION_SIDE_PADDING_PX, paddingRight: SECTION_SIDE_PADDING_PX });
      }
    }
  }

  const section: SectionBlock = {
    id: sectionId,
    type: "section",
    parentId: ROOT_BLOCK_ID,
    childrenIds: top,
    properties: { ...(background === null ? {} : { innerBackgroundColor: background }), ...edgeToEdgePadding },
  };
  return { section, children };
}
