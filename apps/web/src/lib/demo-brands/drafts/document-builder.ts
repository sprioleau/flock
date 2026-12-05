import {
  generateBlockId,
  type BlockType,
  type ButtonBlock,
  type ColumnBlock,
  type DividerBlock,
  type EmailDocument,
  type GlobalStyles,
  type ImageBlock,
  type LinkBlock,
  type RowBlock,
  type SectionBlock,
  type SpacerBlock,
  type TextBlock,
  type TextDoc,
  type TextMark,
} from "@flock/email-sdk";

/*
  A tiny, deterministic flat-document builder for the demo drafts. Ids come
  from a PRNG seeded with the brand slug and draft index, so the same brand
  always yields byte-identical documents (stable canvas keys, stable
  snapshots) while different drafts and brands get different ids.
*/

type ContainerId = string;

type SectionProperties = SectionBlock["properties"];
type RowProperties = RowBlock["properties"];
type ColumnProperties = ColumnBlock["properties"];

function hashSeed(seed: string): number {
  /*
    FNV-1a, 32-bit.
  */
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function createSeededRandom(seed: string): () => number {
  /*
    mulberry32 — small, fast and plenty random for 4-character ids.
  */
  let state = hashSeed(seed);
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function createDocumentBuilder({ seed, globals }: { seed: string; globals: GlobalStyles }) {
  const random = createSeededRandom(seed);
  const doc: EmailDocument = {
    root: { id: "root", type: "root", parentId: null, childrenIds: [], properties: { globals } },
  };

  function nextId(type: Exclude<BlockType, "root">): string {
    let id = generateBlockId(type, random);
    while (doc[id] !== undefined) {
      id = generateBlockId(type, random);
    }
    return id;
  }

  function appendChild(parentId: ContainerId, childId: string) {
    const parent = doc[parentId];
    if (parent === undefined) {
      throw new Error(`[demo-drafts] unknown parent ${parentId}`);
    }
    parent.childrenIds = [...parent.childrenIds, childId] as typeof parent.childrenIds;
  }

  function addSection(properties: SectionProperties = {}): ContainerId {
    const id = nextId("section");
    doc[id] = { id, type: "section", parentId: "root", childrenIds: [], properties };
    appendChild("root", id);
    return id;
  }

  function addRow(sectionId: ContainerId, properties: RowProperties = {}): ContainerId {
    const id = nextId("row");
    doc[id] = { id, type: "row", parentId: sectionId, childrenIds: [], properties };
    appendChild(sectionId, id);
    return id;
  }

  function addColumn(rowId: ContainerId, properties: ColumnProperties = {}): ContainerId {
    const id = nextId("column");
    doc[id] = { id, type: "column", parentId: rowId, childrenIds: [], properties };
    appendChild(rowId, id);
    return id;
  }

  function addText(parentId: ContainerId, properties: TextBlock["properties"]) {
    const id = nextId("text");
    doc[id] = { id, type: "text", parentId, childrenIds: [], properties };
    appendChild(parentId, id);
  }

  function addImage(parentId: ContainerId, properties: ImageBlock["properties"]) {
    const id = nextId("image");
    doc[id] = { id, type: "image", parentId, childrenIds: [], properties };
    appendChild(parentId, id);
  }

  function addButton(parentId: ContainerId, properties: ButtonBlock["properties"]) {
    const id = nextId("button");
    doc[id] = { id, type: "button", parentId, childrenIds: [], properties };
    appendChild(parentId, id);
  }

  function addLink(parentId: ContainerId, properties: LinkBlock["properties"]) {
    const id = nextId("link");
    doc[id] = { id, type: "link", parentId, childrenIds: [], properties };
    appendChild(parentId, id);
  }

  function addDivider(parentId: ContainerId, properties: DividerBlock["properties"] = {}) {
    const id = nextId("divider");
    doc[id] = { id, type: "divider", parentId, childrenIds: [], properties };
    appendChild(parentId, id);
  }

  function addSpacer(parentId: ContainerId, properties: SpacerBlock["properties"]) {
    const id = nextId("spacer");
    doc[id] = { id, type: "spacer", parentId, childrenIds: [], properties };
    appendChild(parentId, id);
  }

  return {
    addSection,
    addRow,
    addColumn,
    addText,
    addImage,
    addButton,
    addLink,
    addDivider,
    addSpacer,
    finish: () => doc,
  };
}

export type DocumentBuilder = ReturnType<typeof createDocumentBuilder>;

/*
  ---------------------------------------------------------------------------
  Rich-text helpers
  ---------------------------------------------------------------------------
*/

type RunStyle = {
  size?: number;
  color?: string;
  font?: string;
  isBold?: boolean;
  isItalic?: boolean;
  href?: string;
};

type TextRun = { type: "text"; text: string; marks?: TextMark[] };
type Inline = TextRun | { type: "hardBreak" };
type TextNode = TextDoc["content"][number];
type Align = "left" | "center" | "right";

export function run(text: string, style: RunStyle = {}): TextRun {
  const marks: TextMark[] = [];
  if (style.isBold === true) {
    marks.push({ type: "bold" });
  }
  if (style.isItalic === true) {
    marks.push({ type: "italic" });
  }
  if (style.size !== undefined || style.color !== undefined || style.font !== undefined) {
    marks.push({
      type: "textStyle",
      attrs: {
        ...(style.size !== undefined ? { fontSize: `${style.size}px` } : {}),
        ...(style.color !== undefined ? { color: style.color } : {}),
        ...(style.font !== undefined ? { fontFamily: style.font } : {}),
      },
    });
  }
  /*
    Link goes last so it wraps the styled span: the span's color wins over
    the global link color, which is what lets a link sit on a dark band.
  */
  if (style.href !== undefined) {
    marks.push({ type: "link", attrs: { href: style.href } });
  }
  return marks.length > 0 ? { type: "text", text, marks } : { type: "text", text };
}

export function lineBreak(): Inline {
  return { type: "hardBreak" };
}

export function heading({ level, align }: { level: 1 | 2 | 3; align?: Align }, content: Inline[]): TextNode {
  return {
    type: "heading",
    attrs: { level, ...(align !== undefined ? { textAlign: align } : {}) },
    content,
  };
}

export function paragraph(content: Inline[], align?: Align): TextNode {
  return {
    type: "paragraph",
    ...(align !== undefined ? { attrs: { textAlign: align } } : {}),
    ...(content.length > 0 ? { content } : {}),
  };
}

export function textDoc(...content: TextNode[]): TextDoc {
  return { type: "doc", content };
}
