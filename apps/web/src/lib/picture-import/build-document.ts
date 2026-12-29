import {
  buildDividerSection,
  BUTTON_FONT_SIZE_RANGE,
  createEmptyDocument,
  generateBlockId,
  ROOT_BLOCK_ID,
  type Block,
  type BlockType,
  type DividerSpec,
  type EmailDocument,
  type TextDoc,
} from "@flock/email-sdk";
import { copyToTextDoc } from "@/lib/copy-to-text-doc";
import type { BandReading, PictureFont, PictureItem } from "./reading";
import { countWords, describeReason, type KeptPart, type PictureImportResult } from "./report";

/*
  The email a picture was read as: one section per band in the band's own
  color, level words as live text, buttons and labels, and everything else
  cut out of the picture. Spacing comes from where things sat.
*/

export const EMAIL_WIDTH_PX = 600;
const MIN_SIDE_PADDING_PX = 16;
const MAX_WEB_FONTS = 8;
/*
  Room for type that runs a little wider than the picture's.
*/
const WRAP_SLACK_PX = 8;

const FONT_STACKS: Record<PictureFont, string> = {
  sans: "Helvetica, Arial, sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
  slab: "Rockwell, 'Courier New', Georgia, serif",
  script: "'Brush Script MT', 'Snell Roundhand', cursive",
  mono: "'Courier New', Courier, monospace",
};

export interface BandCut {
  bandIndex: number;
  /*
    Null for the whole band.
  */
  item: PictureItem | null;
}

export interface BandInput {
  /*
    Height in px at 600 px wide.
  */
  height: number;
  /*
    The band color measured from its pixels.
  */
  edgeColor: string | null;
  reading: BandReading | null;
  dividerBelow?: DividerSpec;
}

export function listBandCuts(bands: readonly BandInput[]): BandCut[] {
  return bands.flatMap(({ reading }, bandIndex): BandCut[] =>
    reading === null
      ? [{ bandIndex, item: null }]
      : reading.items.filter((item) => item.kind === "photo" || item.kind === "art").map((item) => ({ bandIndex, item })),
  );
}

interface PlacedItem {
  item: PictureItem;
  /*
    In email pixels, from the band's top left corner.
  */
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function place({ item, height }: { item: PictureItem; height: number }): PlacedItem {
  const { x, y, width, height: boxHeight } = item.box;
  return {
    item,
    left: x * EMAIL_WIDTH_PX,
    right: (x + width) * EMAIL_WIDTH_PX,
    top: y * height,
    bottom: (y + boxHeight) * height,
  };
}

/*
  Items the width to themselves, and runs of items that share it.
*/
type Group = { kind: "single"; placed: PlacedItem } | { kind: "row"; columns: PlacedItem[][] };

function groupItems(items: readonly PlacedItem[]): Group[] {
  const groups: Group[] = [];
  let run: PlacedItem[] = [];
  const closeRun = () => {
    const numbers = [...new Set(run.map(({ item }) => item.column))].sort((a, b) => a - b);
    if (numbers.length < 2) {
      groups.push(...run.map((placed) => ({ kind: "single" as const, placed })));
    } else {
      const columns = numbers.map((number) => run.filter(({ item }) => item.column === number).sort((a, b) => a.top - b.top));
      groups.push({ kind: "row", columns });
    }
    run = [];
  };
  for (const placed of [...items].sort((a, b) => a.top - b.top)) {
    /*
      A second row of columns starts below everything in the first.
    */
    const isBelowRun = run.length > 0 && placed.top >= Math.max(...run.map(({ bottom }) => bottom)) && new Set(run.map(({ item }) => item.column)).size > 1;
    if (placed.item.column === 0 || isBelowRun) {
      closeRun();
    }
    if (placed.item.column === 0) {
      groups.push({ kind: "single", placed });
    } else {
      run.push(placed);
    }
  }
  closeRun();
  return groups;
}

interface Frame {
  left: number;
  right: number;
}

const NO_PADDING = { paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 };

function clampPx(value: number): number {
  return Math.max(0, Math.round(value));
}

function getReadableOn(fill: string): string {
  const [red, green, blue] = [1, 3, 5].map((start) => Number.parseInt(fill.slice(start, start + 2), 16)) as [number, number, number];
  return red * 0.299 + green * 0.587 + blue * 0.114 > 150 ? "#1f1f1f" : "#ffffff";
}

export function buildPictureDocument({
  bands,
  getCutSrc,
  random = Math.random,
}: {
  bands: readonly BandInput[];
  getCutSrc: (cut: BandCut) => string;
  random?: () => number;
}): PictureImportResult {
  const document = createEmptyDocument() as Record<string, Block>;
  const root = document[ROOT_BLOCK_ID]!;
  const usedIds = new Set(Object.keys(document));
  const parts: KeptPart[] = [];
  const webFonts = new Set<string>();
  let liveWords = 0;

  const allocate = (type: BlockType): string => {
    for (;;) {
      const id = generateBlockId(type, random);
      if (!usedIds.has(id)) {
        usedIds.add(id);
        return id;
      }
    }
  };
  const add = (block: Block): Block => {
    document[block.id] = block;
    return block;
  };

  function getFontFamily({ font, webFont }: PictureItem): string {
    if (webFont === null) {
      return FONT_STACKS[font];
    }
    webFonts.add(webFont);
    return `'${webFont}', ${FONT_STACKS[font]}`;
  }

  function getTextDoc(item: PictureItem): TextDoc {
    const attrs = {
      fontFamily: getFontFamily(item),
      ...(item.size === null ? {} : { fontSize: `${item.size}px` }),
      ...(item.color === null ? {} : { color: item.color }),
    };
    const marks = [...(item.isBold ? [{ type: "bold" }] : []), { type: "textStyle", attrs }];
    const isHeading = item.kind === "heading";
    const level = (item.size ?? 32) >= 34 ? 1 : (item.size ?? 32) >= 24 ? 2 : 3;
    return copyToTextDoc({
      /*
        All-bold copy needs no bold runs inside it.
      */
      text: item.isBold ? item.words.replace(/\*\*/g, "") : item.words,
      marks,
      makeNode: (content) => (isHeading ? { type: "heading", attrs: { level }, content } : { type: "paragraph", content }) as TextDoc["content"][number],
    });
  }

  function textBlock({ item, parentId, properties }: { item: PictureItem; parentId: string; properties: Record<string, number> }): Block {
    return {
      id: allocate("text"),
      type: "text",
      parentId,
      childrenIds: [],
      properties: {
        ...properties,
        text: getTextDoc(item),
        textAlign: item.align,
        lineHeight: item.kind === "heading" ? 1.1 : 1.5,
        ...(item.color === null ? {} : { textColor: item.color }),
      },
    } as Block;
  }

  /*
    A label sizes itself, so padding on its free side could only push the
    email wider than its frame.
  */
  function getHugPadding({ item, properties }: { item: PictureItem; properties: Record<string, number> }): Record<string, number> {
    return {
      paddingLeft: item.align === "left" ? (properties.paddingLeft ?? 0) : 0,
      paddingRight: item.align === "right" ? (properties.paddingRight ?? 0) : 0,
    };
  }

  /*
    A few words on a filled shape: a row that hugs one colored cell. First
    block is the row.
  */
  function labelBlocks({ item, fill, parentId, properties }: { item: PictureItem; fill: string; parentId: string; properties: Record<string, number> }): Block[] {
    const rowId = allocate("row");
    const columnId = allocate("column");
    const size = item.size ?? 14;
    const color = item.color ?? getReadableOn(fill);
    const text = textBlock({ item: { ...item, kind: "label", color, align: "center" }, parentId: columnId, properties: NO_PADDING });
    return [
      { id: rowId, type: "row", parentId, childrenIds: [columnId], properties: { ...properties, ...getHugPadding({ item, properties }), align: item.align } } as Block,
      {
        id: columnId,
        type: "column",
        parentId: rowId,
        childrenIds: [text.id],
        properties: {
          width: "fit",
          backgroundColor: fill,
          borderRadius: item.radius,
          paddingTop: clampPx(Math.min(size * 0.35, 14)),
          paddingBottom: clampPx(Math.min(size * 0.35, 14)),
          paddingLeft: clampPx(Math.min(size, 28)),
          paddingRight: clampPx(Math.min(size, 28)),
        },
      } as Block,
      text,
    ];
  }

  function imageBlock({ cut, parentId, box, properties }: { cut: BandCut; parentId: string; box: { width: number }; properties: Record<string, unknown> }): Block {
    const { item } = cut;
    return {
      id: allocate("image"),
      type: "image",
      parentId,
      childrenIds: [],
      properties: {
        ...properties,
        src: getCutSrc(cut),
        alt: (item?.words.replace(/\*\*/g, "").replace(/\s+/g, " ") || item?.description || "").slice(0, 300),
        width: Math.max(1, Math.round(box.width)),
        ...(item?.kind === "photo" && item.radius > 0 ? { borderRadius: Math.min(item.radius, Math.round(box.width / 2)) } : {}),
      },
    } as Block;
  }

  /*
    Where the item sits across its frame, as padding that keeps its place on
    the left or right and stays even when it is centered.
  */
  function getSidePadding({ placed, frame }: { placed: PlacedItem; frame: Frame }): { paddingLeft: number; paddingRight: number } {
    const left = placed.left - frame.left;
    const right = frame.right - placed.right;
    const floor = frame.right - frame.left >= EMAIL_WIDTH_PX ? MIN_SIDE_PADDING_PX : 0;
    /*
      A headline that carries its own line breaks gets all the room there is,
      so a slightly wider font can't add one.
    */
    if (placed.item.words.includes("\n")) {
      return {
        paddingLeft: placed.item.align === "left" ? clampPx(left) : floor,
        paddingRight: placed.item.align === "right" ? clampPx(right) : floor,
      };
    }
    if (placed.item.align === "center") {
      const even = clampPx(Math.max(floor, Math.min(left, right) - WRAP_SLACK_PX));
      return { paddingLeft: even, paddingRight: even };
    }
    const loose = (value: number) => clampPx(Math.max(floor, value - WRAP_SLACK_PX));
    return placed.item.align === "right" ? { paddingLeft: loose(left), paddingRight: clampPx(right) } : { paddingLeft: clampPx(left), paddingRight: loose(right) };
  }

  /*
    One item under `parentId`. `gap` is the empty space above it.
  */
  function addItem({ placed, bandIndex, parentId, frame, gap }: { placed: PlacedItem; bandIndex: number; parentId: string; frame: Frame; gap: number }): string {
    const { item } = placed;
    const side = getSidePadding({ placed, frame });
    const properties = { paddingTop: clampPx(gap), paddingBottom: 0, ...side };

    if (item.kind === "photo" || item.kind === "art") {
      const cut = { bandIndex, item };
      const width = placed.right - placed.left;
      const isEdgeToEdge = width >= (frame.right - frame.left) * 0.97;
      const image = add(
        imageBlock({
          cut,
          parentId,
          box: { width: isEdgeToEdge ? frame.right - frame.left : width },
          properties: {
            paddingTop: clampPx(gap),
            paddingBottom: 0,
            paddingLeft: isEdgeToEdge || item.align !== "left" ? 0 : side.paddingLeft,
            paddingRight: isEdgeToEdge || item.align !== "right" ? 0 : side.paddingRight,
            align: item.align,
          },
        }),
      );
      if (item.words !== "" && item.keptBecause !== null) {
        const liveItem: PictureItem = { ...item, kind: (item.size ?? 16) >= 22 ? "heading" : "text" };
        const live =
          item.fill === null
            ? [textBlock({ item: liveItem, parentId, properties })]
            : labelBlocks({ item: liveItem, fill: item.fill, parentId, properties });
        const words = item.words.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
        parts.push({
          id: image.id,
          title: words.length > 44 ? `“${words.slice(0, 41).trimEnd()}…”` : `“${words}”`,
          words,
          reason: item.keptBecause,
          why: describeReason(item.keptBecause),
          src: (image.properties as { src: string }).src,
          image,
          live,
        });
      }
      return image.id;
    }

    liveWords += countWords(item.words);
    if (item.kind === "button") {
      const size = Math.min(Math.max(item.size ?? 16, BUTTON_FONT_SIZE_RANGE.min), BUTTON_FONT_SIZE_RANGE.max);
      const fill = item.fill ?? "#1f1f1f";
      const height = placed.bottom - placed.top;
      const label = item.words.replace(/\*\*/g, "").replace(/\s+/g, " ");
      return add({
        id: allocate("button"),
        type: "button",
        parentId,
        childrenIds: [],
        properties: {
          ...NO_PADDING,
          paddingTop: clampPx(gap),
          ...(item.align === "left" ? { paddingLeft: side.paddingLeft } : item.align === "right" ? { paddingRight: side.paddingRight } : {}),
          label,
          href: "https://example.com",
          backgroundColor: fill,
          textColor: item.color ?? getReadableOn(fill),
          align: item.align,
          borderRadius: item.radius,
          fontSize: size,
          fontWeight: item.isBold ? 700 : 400,
          fontFamily: getFontFamily(item),
          verticalPadding: Math.min(32, Math.max(8, clampPx((height - size * 1.2) / 2))),
          /*
            Half an em a letter is close for most sans type.
          */
          horizontalPadding: Math.min(60, Math.max(14, clampPx((placed.right - placed.left - label.length * size * 0.5) / 2))),
        },
      } as Block).id;
    }
    if (item.kind === "label" && item.fill !== null) {
      const blocks = labelBlocks({ item, fill: item.fill, parentId, properties });
      blocks.forEach(add);
      return blocks[0]!.id;
    }
    return add(textBlock({ item, parentId, properties })).id;
  }

  function addStack({ items, bandIndex, parentId, frame, top }: { items: PlacedItem[]; bandIndex: number; parentId: string; frame: Frame; top: number }): string[] {
    let cursor = top;
    return items.map((placed) => {
      const id = addItem({ placed, bandIndex, parentId, frame, gap: placed.top - cursor });
      cursor = Math.max(cursor, placed.bottom);
      return id;
    });
  }

  function addRow({ columns, bandIndex, parentId, gap }: { columns: PlacedItem[][]; bandIndex: number; parentId: string; gap: number }): string {
    const rowId = allocate("row");
    const top = Math.min(...columns.flat().map((placed) => placed.top));
    const extents = columns.map((items) => ({
      left: Math.min(...items.map((placed) => placed.left)),
      right: Math.max(...items.map((placed) => placed.right)),
    }));
    /*
      Neighbors meet halfway between their contents.
    */
    const edges = [0, ...extents.slice(1).map(({ left }, index) => Math.round((extents[index]!.right + left) / 2)), EMAIL_WIDTH_PX];
    const columnIds = columns.map((items, index) => {
      const frame = { left: edges[index]!, right: edges[index + 1]! };
      const columnId = allocate("column");
      const childrenIds = addStack({ items, bandIndex, parentId: columnId, frame, top });
      const widthPercent = Math.round(((frame.right - frame.left) / EMAIL_WIDTH_PX) * 10_000) / 100;
      add({ id: columnId, type: "column", parentId: rowId, childrenIds, properties: { ...NO_PADDING, widthPercent, verticalAlign: "top" } } as Block);
      return columnId;
    });
    add({ id: rowId, type: "row", parentId, childrenIds: columnIds, properties: { ...NO_PADDING, paddingTop: clampPx(gap) } } as Block);
    return rowId;
  }

  const sectionIds = bands.flatMap((band, bandIndex) => {
    const sectionId = allocate("section");
    const background = band.edgeColor ?? band.reading?.background ?? null;
    const childrenIds: string[] = [];
    let cursor = 0;
    if (band.reading === null) {
      const image = add(imageBlock({ cut: { bandIndex, item: null }, parentId: sectionId, box: { width: EMAIL_WIDTH_PX }, properties: NO_PADDING }));
      childrenIds.push(image.id);
      cursor = band.height;
      parts.push({
        id: image.id,
        title: `Part ${bandIndex + 1} of your picture`,
        words: "",
        reason: "unread",
        why: describeReason("unread"),
        src: (image.properties as { src: string }).src,
        image,
        live: [],
      });
    } else {
      for (const group of groupItems(band.reading.items.map((item) => place({ item, height: band.height })))) {
        const placed = group.kind === "single" ? [group.placed] : group.columns.flat();
        const gap = Math.min(...placed.map(({ top }) => top)) - cursor;
        childrenIds.push(
          group.kind === "single"
            ? addItem({ placed: group.placed, bandIndex, parentId: sectionId, frame: { left: 0, right: EMAIL_WIDTH_PX }, gap })
            : addRow({ columns: group.columns, bandIndex, parentId: sectionId, gap }),
        );
        cursor = Math.max(cursor, ...placed.map(({ bottom }) => bottom));
      }
    }
    add({
      id: sectionId,
      type: "section",
      parentId: ROOT_BLOCK_ID,
      childrenIds,
      properties: { ...NO_PADDING, paddingBottom: clampPx(band.height - cursor), ...(background === null ? {} : { innerBackgroundColor: background }) },
    } as Block);
    if (band.dividerBelow === undefined) {
      return [sectionId];
    }
    const divider = buildDividerSection({ spec: band.dividerBelow, contentWidth: EMAIL_WIDTH_PX, random });
    [divider.section, ...divider.children].forEach((block) => {
      usedIds.add(block.id);
      add(block);
    });
    return [sectionId, divider.section.id];
  });

  document[ROOT_BLOCK_ID] = {
    ...root,
    childrenIds: sectionIds,
    properties: {
      ...root.properties,
      globals: { emailBackgroundColor: "#ffffff", contentBackgroundColor: "#ffffff", contentWidth: EMAIL_WIDTH_PX },
      ...(webFonts.size === 0
        ? {}
        : { webFonts: [...webFonts].slice(0, MAX_WEB_FONTS).map((family) => ({ family, url: `https://fonts.googleapis.com/css2?family=${family.replaceAll(" ", "+")}:wght@400;700&display=swap` })) }),
    },
  } as Block;
  return {
    document: document as EmailDocument,
    parts,
    isRead: bands.some((band) => band.reading !== null),
    liveWords,
    sourceHtml: buildSourceHtml(bands),
  };
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/*
  The words as plain HTML, kept as the import's source so the agent can
  check a draft against what the picture said.
*/
function buildSourceHtml(bands: readonly BandInput[]): string {
  const lines = bands.flatMap(({ reading }) => (reading?.items ?? []).filter((item) => item.words !== "").map((item) => `<p>${escapeHtml(item.words.replace(/\*\*/g, ""))}</p>`));
  return lines.length === 0 ? "<p>Imported from a picture.</p>" : lines.join("\n");
}

