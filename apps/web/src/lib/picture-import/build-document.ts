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
import { getIsOnCard, type PictureCard } from "./cards";
import { EMAIL_WIDTH_PX } from "./email-width";
import { breakLabel, evenOutCards, getIsOneLine, getLean, groupItems, matchSizes, stretchCopy, type PlacedItem } from "./layout";
import type { BandReading, PictureFont, PictureItem } from "./reading";
import { countWords, describeReason, LAYERED_COPY, type KeptPart, type PictureImportResult } from "./report";

/*
  How a picture is named to people: no bold marks, no ring from a gift tag.
*/
function toPlainWords(words: string): string {
  return words.replace(/\*\*/g, "").replace(/\s+/g, " ").trim().replace(/^[○•◦]\s*/, "");
}

/*
  The email a picture was read as: one section per band in the band's own
  color, level words as live text, buttons and labels, and everything else
  cut out of the picture. Spacing comes from where things sat.
*/

const MIN_SIDE_PADDING_PX = 16;
const MAX_WEB_FONTS = 8;
/*
  Room for type that runs a little wider than the picture's.
*/
const WRAP_SLACK_PX = 8;
const WRAP_SLACK_SHARE = 0.06;
const WRAP_ROOM_PX = 2;
const MEASURED_SLACK_SHARE = 0.025;

/*
  Tight headline lines let a "g" hang below the text, so it gets a little
  room before whatever comes next.
*/
const HEADING_DROP_SHARE = 0.15;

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
  /*
    A picture behind the whole section, without the words.
  */
  backdropSrc?: string | null;
  cards?: readonly PictureCard[];
  dividerBelow?: DividerSpec;
}

export function listBandCuts(bands: readonly BandInput[]): BandCut[] {
  return bands.flatMap(({ reading }, bandIndex): BandCut[] =>
    reading === null
      ? [{ bandIndex, item: null }]
      : reading.items.filter((item) => item.kind === "photo" || item.kind === "art").map((item) => ({ bandIndex, item })),
  );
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
  Everything on a card moves as one.
*/
function gatherCards({ items, cards, height }: { items: readonly PlacedItem[]; cards: readonly PictureCard[]; height: number }): PlacedItem[] {
  return cards.reduce<PlacedItem[]>((left, style) => {
    const own = left.filter(({ item, card }) => card === undefined && getIsOnCard({ box: item.box, card: style }));
    const [first] = own;
    if (first === undefined) {
      return left;
    }
    const box = { left: style.box.x * EMAIL_WIDTH_PX, right: (style.box.x + style.box.width) * EMAIL_WIDTH_PX, top: style.box.y * height, bottom: (style.box.y + style.box.height) * height };
    return [...left.filter((placed) => !own.includes(placed)), { ...box, item: { ...first.item, kind: "art" as const }, card: { style, items: own } }];
  }, [...items]);
}

interface Frame {
  left: number;
  right: number;
}

const STRIP_LINE_HEIGHT = 1.4;
const NO_PADDING = { paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 };

function getDrop({ item }: PlacedItem): number {
  return item.kind === "heading" && item.isMeasured !== true ? Math.round((item.size ?? 0) * HEADING_DROP_SHARE) : 0;
}

function clampPx(value: number): number {
  return Math.max(0, Math.round(value));
}

function getReadableOn(fill: string): string {
  const [red, green, blue] = [1, 3, 5].map((start) => Number.parseInt(fill.slice(start, start + 2), 16)) as [number, number, number];
  return red * 0.299 + green * 0.587 + blue * 0.114 > 150 ? "#1f1f1f" : "#ffffff";
}

/*
  Links in a row are underlined one by one, not the dots between them.
*/
function underlineLinksOnly<Run extends { type: string; text?: string; marks?: { type: string }[] }>(run: Run): Run[] {
  if (run.text === undefined || run.marks?.some(({ type }) => type === "underline") !== true) {
    return [run];
  }
  return run.text
    .split(/(\s*[•·|]\s*)/)
    .filter((text) => text !== "")
    .map((text, index) => ({ ...run, text, ...(index % 2 === 1 ? { marks: run.marks!.filter(({ type }) => type !== "underline") } : {}) }));
}

export function buildPictureDocument({
  bands,
  getCutSrc,
  getIsLayered = () => false,
  random = Math.random,
}: {
  bands: readonly BandInput[];
  getCutSrc: (cut: BandCut) => string;
  /*
    True when the cut was saved with its layers, so its words can be changed
    in the layer editor.
  */
  getIsLayered?: (cut: BandCut) => boolean;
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
    const marks = [...(item.isBold ? [{ type: "bold" }] : []), ...(item.isUnderlined === true ? [{ type: "underline" }] : []), { type: "textStyle", attrs }];
    /*
      Headings are set bold, so a light one is large body type.
    */
    const isHeading = item.kind === "heading" && item.isBold;
    const level = (item.size ?? 32) >= 34 ? 1 : (item.size ?? 32) >= 24 ? 2 : 3;
    return copyToTextDoc({
      /*
        All-bold copy needs no bold runs inside it.
      */
      text: (item.isBold ? item.words.replace(/\*\*/g, "") : item.words).replace(/ {2,}/g, (gap) => Array.from(gap, (_, index) => (index % 2 === 0 ? "\u00a0" : " ")).join("")),
      marks,
      makeNode: (all) => {
        const content = all.flatMap(underlineLinksOnly);
        return (isHeading ? { type: "heading", attrs: { level }, content } : { type: "paragraph", content }) as TextDoc["content"][number];
      },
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
        lineHeight: item.lineHeight ?? (item.kind === "heading" ? 1.1 : 1.5),
        ...(item.color === null ? {} : { textColor: item.color }),
        ...(item.letterSpacing === undefined ? {} : { letterSpacing: item.letterSpacing }),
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
  function labelBlocks({ item, fill, parentId, textAlign = "center", properties, room }: { item: PictureItem; room?: number; fill: string | null; parentId: string; textAlign?: PictureItem["align"]; properties: Record<string, number> }): Block[] {
    const rowId = allocate("row");
    const columnId = allocate("column");
    const size = item.size ?? 14;
    /*
      The line around the words shows exactly how much room they had.
    */
    const line = item.outline?.size ?? 0;
    const lineCount = item.words.split("\n").length;
    const [across, down] = [Math.min(size, 28), Math.min(size * 0.35, 14)];
    const paddingX = item.outline === undefined || item.wordsWidth === undefined ? across : Math.min(size * 2, Math.max(4, (item.box.width * EMAIL_WIDTH_PX - item.wordsWidth) / 2 - line));
    const paddingY = room === undefined ? down : Math.min(size, Math.max(2, (room - lineCount * size * (item.lineHeight ?? 1.5)) / 2 - line));
    const color = item.color ?? (fill === null ? null : getReadableOn(fill));
    const text = textBlock({ item: { ...item, kind: "label", color, align: textAlign }, parentId: columnId, properties: NO_PADDING });
    return [
      { id: rowId, type: "row", parentId, childrenIds: [columnId], properties: { ...properties, ...getHugPadding({ item, properties }), align: item.align } } as Block,
      {
        id: columnId,
        type: "column",
        parentId: rowId,
        childrenIds: [text.id],
        properties: {
          width: "fit",
          ...(fill === null ? {} : { backgroundColor: fill }),
          ...(item.outline === undefined ? {} : { borderSize: item.outline.size, borderColor: item.outline.color }),
          borderRadius: item.radius,
          paddingTop: clampPx(paddingY),
          paddingBottom: clampPx(paddingY),
          paddingLeft: clampPx(paddingX),
          paddingRight: clampPx(paddingX),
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
        alt: (toPlainWords(item?.words ?? "") || item?.description || "").slice(0, 300),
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
    /*
      Words that ran from edge to edge keep the room they had.
    */
    const spare = placed.item.wordsWidth === undefined || !getIsOneLine(placed) ? MIN_SIDE_PADDING_PX : clampPx(Math.max(0, (EMAIL_WIDTH_PX - placed.item.wordsWidth - WRAP_SLACK_PX) / 2));
    const floor = placed.item.kind !== "rule" && frame.right - frame.left >= EMAIL_WIDTH_PX ? Math.min(MIN_SIDE_PADDING_PX, spare) : 0;
    /*
      One line, or a headline that carries its own line breaks, gets all the
      room there is, so a slightly wider font can't add one.
    */
    if ((placed.item.kind !== "rule" && getIsOneLine(placed)) || placed.item.words.includes("\n")) {
      /*
        Centered words in a column stand where they stood, which is not always
        the middle of the column.
      */
      const shift = placed.item.align === "center" && frame.right - frame.left < EMAIL_WIDTH_PX ? left - right : 0;
      const [push, pull] = [clampPx(shift - WRAP_SLACK_PX), clampPx(-shift - WRAP_SLACK_PX)];
      return {
        paddingLeft: placed.item.align === "left" ? clampPx(left) : Math.max(floor, push),
        paddingRight: placed.item.align === "right" ? clampPx(right) : Math.max(floor, pull),
      };
    }
    const slack = placed.item.kind === "rule" ? 0 : placed.item.isMeasured === true ? Math.max(4, (placed.right - placed.left) * MEASURED_SLACK_SHARE) : Math.max(WRAP_SLACK_PX, (placed.right - placed.left) * WRAP_SLACK_SHARE);
    const { size, wrap } = placed.item;
    /*
      How far a column can open up and still break at the same words.
    */
    const getSlack = (sides: 1 | 2): number => {
      const width = placed.right - placed.left;
      if (wrap === undefined || size === null || (wrap.most - wrap.least) * size < WRAP_ROOM_PX * 2) return slack;
      const wanted = Math.min(wrap.most * size - WRAP_ROOM_PX, Math.max(wrap.least * size + WRAP_ROOM_PX, width + slack * sides));
      return (wanted - width) / sides;
    };
    if (placed.item.align === "center") {
      const even = clampPx(Math.max(floor, Math.min(left, right) - getSlack(2)));
      return { paddingLeft: even, paddingRight: even };
    }
    const loose = (value: number) => clampPx(Math.max(floor, value - getSlack(1)));
    return placed.item.align === "right" ? { paddingLeft: loose(left), paddingRight: clampPx(right) } : { paddingLeft: clampPx(left), paddingRight: loose(right) };
  }

  /*
    One item under `parentId`. `gap` is the empty space above it.
  */
  function addItem({ placed: found, bandIndex, parentId, frame, gap }: { placed: PlacedItem; bandIndex: number; parentId: string; frame: Frame; gap: number }): string {
    /*
      Shapes stand where they stood. Only words have an alignment of their own.
      A label with words set left keeps its left edge.
    */
    const isShape = found.item.kind !== "heading" && found.item.kind !== "text";
    const isLeftLabel = found.item.kind === "label" && found.item.align === "left";
    const placed = isShape && !isLeftLabel ? { ...found, item: { ...found.item, align: getLean({ placed: found, frame }) } } : found;
    const { item } = placed;
    const cut = { bandIndex, item: found.item };
    const side = getSidePadding({ placed, frame });
    const properties = { paddingTop: clampPx(gap), paddingBottom: 0, ...side };

    if (item.kind === "rule") {
      const block = { id: allocate("divider"), type: "divider", parentId, childrenIds: [], properties: { ...properties, ...(item.color === null ? {} : { color: item.color }), thickness: Math.max(1, Math.round(placed.bottom - placed.top)) } };
      return add(block as Block).id;
    }
    if (item.kind === "photo" || item.kind === "art") {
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
        const words = toPlainWords(item.words);
        parts.push({
          id: image.id,
          title: words.length > 44 ? `“${words.slice(0, 41).trimEnd()}…”` : `“${words}”`,
          words,
          reason: item.keptBecause,
          isLayered: getIsLayered(cut),
          why: getIsLayered(cut) ? LAYERED_COPY : describeReason(item.keptBecause),
          src: (image.properties as { src: string }).src,
          image,
          live,
        });
      }
      if (item.isMissed === true && item.keptBecause === "unread") {
        parts.push({ id: image.id, title: `A picture in part ${bandIndex + 1}`, words: "", reason: "unread", isLayered: false, why: describeReason("unread"), src: (image.properties as { src: string }).src, image, live: [] });
      }
      return image.id;
    }

    liveWords += countWords(item.words);
    if (item.kind === "button" && item.fill === null) {
      /*
        A call to action with no shape behind it is a text link.
      */
      return add({
        id: allocate("link"),
        type: "link",
        parentId,
        childrenIds: [],
        properties: {
          ...properties,
          text: item.words.replace(/\*\*/g, "").replace(/\s+/g, " "),
          href: "https://example.com",
          ...(item.isUnderlined === undefined ? {} : { isUnderlined: item.isUnderlined }),
          ...(item.color === null ? {} : { textColor: item.color }),
          ...(item.size === null ? {} : { fontSize: item.size }),
          fontFamily: getFontFamily(item),
          align: item.align,
        },
      } as Block).id;
    }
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
          ...(item.letterSpacing === undefined ? {} : { letterSpacing: item.letterSpacing }),
          fontFamily: getFontFamily(item),
          verticalPadding: Math.min(32, Math.max(8, clampPx((height - size * 1.2) / 2))),
          /*
            Half an em a letter is close for most sans type.
          */
          horizontalPadding: Math.min(60, Math.max(14, clampPx((placed.right - placed.left - (item.wordsWidth ?? label.length * size * 0.5)) / 2))),
        },
      } as Block).id;
    }
    if (item.isStrip === true && item.fill !== null) {
      /*
        A band of its own color takes the whole width, so the space above it
        stays outside.
      */
      const room = clampPx(Math.max(0, placed.bottom - placed.top - (item.size ?? 14) * STRIP_LINE_HEIGHT) / 2);
      const block = textBlock({ item: { ...item, lineHeight: STRIP_LINE_HEIGHT }, parentId, properties: { ...NO_PADDING, paddingTop: room, paddingBottom: room } });
      return add({ ...block, properties: { ...block.properties, backgroundColor: item.fill } } as Block).id;
    }
    if (item.kind === "label" && (item.fill !== null || item.outline !== undefined)) {
      const size = item.size ?? 14;
      const isFitting = item.wordsWidth !== undefined && item.wordsWidth <= placed.right - placed.left;
      const words = isFitting ? item.words : breakLabel({ words: item.words, size, room: placed.right - placed.left - Math.min(size, 28) * 2 + WRAP_SLACK_PX });
      const blocks = labelBlocks({ item: { ...item, words }, fill: item.fill, parentId, textAlign: found.item.align, properties, ...(item.outline === undefined ? {} : { room: placed.bottom - placed.top }) });
      blocks.forEach(add);
      return blocks[0]!.id;
    }
    return add(textBlock({ item, parentId, properties: { ...properties, paddingBottom: getDrop(placed) } })).id;
  }

  /*
    Everything in a frame from `top` down, as the blocks to put in it and
    where they end.
  */
  function addGroups({ items, bandIndex, parentId, frame, top }: { items: readonly PlacedItem[]; bandIndex: number; parentId: string; frame: Frame; top: number }): { childrenIds: string[]; bottom: number } {
    let cursor = top;
    const childrenIds = groupItems(items).map((group) => {
      const placed = group.kind === "single" ? [group.placed] : group.columns.flat();
      const gap = Math.min(...placed.map((one) => one.top)) - cursor;
      cursor = Math.max(cursor, ...placed.map((one) => one.bottom + getDrop(one)));
      const cards = placed.filter((one) => one.card !== undefined);
      if (cards.length === placed.length) {
        return addCards({ cards, bandIndex, parentId, frame, gap });
      }
      return group.kind === "single" ? addItem({ placed: group.placed, bandIndex, parentId, frame, gap }) : addRow({ columns: group.columns, bandIndex, parentId, frame, gap });
    });
    return { childrenIds, bottom: cursor };
  }

  /*
    Cards side by side: one row whose columns are the cards themselves, so
    they stay equally tall whatever is written on them.
  */
  function addCards({ cards, bandIndex, parentId, frame, gap }: { cards: readonly PlacedItem[]; bandIndex: number; parentId: string; frame: Frame; gap: number }): string {
    const rowId = allocate("row");
    const [top, bottom] = [Math.min(...cards.map((card) => card.top)), Math.max(...cards.map((card) => card.bottom))];
    const width = cards.reduce((sum, card) => sum + card.right - card.left, 0);
    const columnIds = evenOutCards(cards).map(({ card, left, right }) => {
      const { style, items } = card!;
      const { border, shadow, fill, radius } = style;
      const outline = border?.size ?? 0;
      const columnId = allocate("column");
      const { childrenIds, bottom: end } = addGroups({ items, bandIndex, parentId: columnId, frame: { left: left + outline, right: right - outline }, top: top + outline });
      add({
        id: columnId,
        type: "column",
        parentId: rowId,
        childrenIds,
        properties: {
          ...NO_PADDING,
          paddingBottom: clampPx(bottom - outline - end),
          ...(cards.length === 1 ? {} : { widthPercent: Math.round(((right - left) / width) * 10_000) / 100 }),
          verticalAlign: "top",
          backgroundColor: fill,
          ...(radius > 0 ? { borderRadius: radius } : {}),
          ...(border === null ? {} : { borderSize: border.size, borderColor: border.color }),
          ...(shadow === null ? {} : { shadow }),
        },
      } as Block);
      return columnId;
    });
    const room = cards.slice(1).map((card, index) => card.left - cards[index]!.right);
    add({
      id: rowId,
      type: "row",
      parentId,
      childrenIds: columnIds,
      properties: { ...NO_PADDING, paddingTop: clampPx(gap), paddingLeft: clampPx(cards[0]!.left - frame.left), paddingRight: clampPx(frame.right - cards.at(-1)!.right), ...(room.length === 0 ? {} : { gap: clampPx(room.reduce((sum, value) => sum + value, 0) / room.length) }) },
    } as Block);
    return rowId;
  }

  function addRow({ columns, bandIndex, parentId, frame, gap }: { columns: PlacedItem[][]; bandIndex: number; parentId: string; frame: Frame; gap: number }): string {
    const rowId = allocate("row");
    const top = Math.min(...columns.flat().map((placed) => placed.top));
    const extents = columns.map((items) => ({
      left: Math.min(...items.map((placed) => placed.left)),
      right: Math.max(...items.map((placed) => placed.right)),
    }));
    /*
      Neighbors meet halfway between their contents.
    */
    const edges = [frame.left, ...extents.slice(1).map(({ left }, index) => Math.round((extents[index]!.right + left) / 2)), frame.right];
    const columnIds = columns.map((items, index) => {
      const inner = { left: edges[index]!, right: edges[index + 1]! };
      const columnId = allocate("column");
      const { childrenIds } = addGroups({ items, bandIndex, parentId: columnId, frame: inner, top });
      const widthPercent = Math.round(((inner.right - inner.left) / (frame.right - frame.left)) * 10_000) / 100;
      add({ id: columnId, type: "column", parentId: rowId, childrenIds, properties: { ...NO_PADDING, widthPercent, verticalAlign: "top" } } as Block);
      return columnId;
    });
    add({ id: rowId, type: "row", parentId, childrenIds: columnIds, properties: { ...NO_PADDING, paddingTop: clampPx(gap) } } as Block);
    return rowId;
  }

  const placedBands = matchSizes(bands.map((band) => (band.reading?.items ?? []).map((item) => place({ item, height: band.height }))));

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
        isLayered: false,
        why: describeReason("unread"),
        src: (image.properties as { src: string }).src,
        image,
        live: [],
      });
    } else {
      const items = gatherCards({ items: stretchCopy({ items: placedBands[bandIndex]!, height: band.height }), cards: band.cards ?? [], height: band.height });
      const { childrenIds: made, bottom } = addGroups({ items, bandIndex, parentId: sectionId, frame: { left: 0, right: EMAIL_WIDTH_PX }, top: 0 });
      childrenIds.push(...made);
      cursor = bottom;
    }
    add({
      id: sectionId,
      type: "section",
      parentId: ROOT_BLOCK_ID,
      childrenIds,
      properties: { ...NO_PADDING, paddingBottom: clampPx(band.height - cursor), ...(background === null ? {} : { innerBackgroundColor: background }), ...(band.backdropSrc == null ? {} : { backgroundImageUrl: band.backdropSrc, backgroundSize: "cover", backgroundPosition: "top center" }) },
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
    isRead: bands.some((band) => band.reading !== null && band.reading.items.length > 0),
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

