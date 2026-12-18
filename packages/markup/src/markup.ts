import {
  ROOT_BLOCK_ID,
  generateBlockId,
  getComponentInstance,
  getHasComponents,
  type Block,
  type BlockId,
  type BlockType,
  type ComponentDefinition,
  type ComponentDefinitions,
  type EmailDocument,
} from "@flock/email-sdk";
import {
  COMPONENT_TAG,
  TEXT_OVERRIDE_REF,
  USE_TAG,
  getDefinitions,
  readInstanceOverrides,
  splitInstanceOverrides,
} from "./components";
import { decodeHTML } from "entities";
import { parseDocument } from "htmlparser2";
import {
  GLOBAL_STYLE_KINDS,
  MARK_ATTR_KINDS,
  PROPERTY_KINDS_BY_BLOCK_TYPE,
  parseAttributeValue,
} from "./property-types";

/*
  Flock markup: the same block tree as the JSON flat map, written the way a
  model reads and writes most fluently — as HTML-shaped tags.

    <email globals…>
      <section id=sec_hero paddingTop=32>
        <text id=txt_lead><h1>Spring is here</h1><p>Hi <b>there</b></p></text>
        <button id=btn_prim href="https://…" backgroundColor=#1f6f5c>Shop</button>
      </section>
    </email>

  The mapping is lossless and one to one:
  - one tag per block, named by its type, carrying its id;
  - every property is an attribute under its exact schema name;
  - nesting replaces parentId / childrenIds;
  - a text block's rich-text doc is written as <h1>–<h3>/<p> with inline
    <b> <i> <u> <s> <a> <span> <mark> <br/>;
  - a button's label, a link's text and a code block's code sit inside the
    tag, because that is where a model expects visible text to be.

  The JSON flat map stays the stored format and the SDK stays the authority:
  everything parsed here is validated by the SDK's Zod schemas when it is
  applied, so the markup layer adds no second source of truth.
*/

/*
  The property each leaf writes as its tag's inner text.
*/
export const INNER_TEXT_PROPERTY_BY_TYPE: Readonly<Record<string, string>> = {
  button: "label",
  link: "text",
  code: "code",
};

const MARK_TAG_BY_TYPE: Readonly<Record<string, string>> = {
  bold: "b",
  italic: "i",
  underline: "u",
  strike: "s",
  link: "a",
  textStyle: "span",
  highlight: "mark",
};

/*
  Tag → mark type, including the synonyms models reach for.
*/
const MARK_TYPE_BY_TAG: Readonly<Record<string, string>> = {
  b: "bold",
  strong: "bold",
  i: "italic",
  em: "italic",
  u: "underline",
  s: "strike",
  del: "strike",
  strike: "strike",
  a: "link",
  span: "textStyle",
  mark: "highlight",
};

const BLOCK_TAGS: ReadonlySet<string> = new Set(PROPERTY_KINDS_BY_BLOCK_TYPE.keys());

/*
  ---------------------------------------------------------------------------
  Serialize
  ---------------------------------------------------------------------------
*/

/*
  Newlines inside text are written as &#10; so that every RAW newline in
  markup is formatting (indentation between tags), never content. That is
  what lets the parser drop formatting whitespace without ever eating a
  newline that belongs to the email.
*/
export function escapeText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, "&#10;")
    .replace(/\r/g, "&#13;");
}

const BARE_ATTRIBUTE_VALUE = /^[#\w.%-]+$/;

export function formatAttributeValue(value: unknown): string {
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "string") {
    return BARE_ATTRIBUTE_VALUE.test(value)
      ? value
      : `"${escapeText(value).replace(/"/g, "&quot;")}"`;
  }
  return `'${escapeText(JSON.stringify(value)).replace(/'/g, "&#39;")}'`;
}

export function formatAttributes(values: Record<string, unknown>): string {
  return Object.entries(values)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => ` ${name}=${formatAttributeValue(value)}`)
    .join("");
}

interface TextRunLike {
  type: string;
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

interface TextNodeLike {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TextRunLike[];
}

/*
  Two plain runs side by side would read back as one. Tiptap normally
  merges them, but imported documents can hold them, so an empty comment
  keeps the boundary (one token, and only where it is needed).
*/
const RUN_BOUNDARY = "<!---->";

function getIsPlainTextRun(run: TextRunLike | undefined): boolean {
  return run !== undefined && run.type === "text" && (run.marks ?? []).length === 0;
}

function serializeInline(runs: readonly TextRunLike[] | undefined): string {
  const allRuns = runs ?? [];
  return allRuns
    .map((run, index) => {
      const boundary = getIsPlainTextRun(run) && getIsPlainTextRun(allRuns[index - 1]) ? RUN_BOUNDARY : "";
      return boundary + serializeRun(run);
    })
    .join("");
}

function serializeRun(run: TextRunLike): string {
  if (run.type === "hardBreak") return "<br/>";
  let html = escapeText(run.text ?? "");
  for (const mark of [...(run.marks ?? [])].reverse()) {
    const tag = MARK_TAG_BY_TYPE[mark.type] ?? "span";
    html = `<${tag}${formatAttributes(mark.attrs ?? {})}>${html}</${tag}>`;
  }
  return html;
}

export function serializeTextDoc(doc: { content?: TextNodeLike[] }): string {
  return (doc.content ?? [])
    .map((node) => {
      const { level, ...otherAttrs } = (node.attrs ?? {}) as Record<string, unknown>;
      const tag = node.type === "heading" ? `h${String(level)}` : "p";
      return `<${tag}${formatAttributes(otherAttrs)}>${serializeInline(node.content)}</${tag}>`;
    })
    .join("");
}

export interface ToMarkupOptions {
  /*
    Indent nested blocks one per line (default). False writes one line —
    the smallest form, for tool results.
  */
  shouldIndent?: boolean;
}

function serializeBlock({
  doc,
  blockId,
  depth,
  shouldIndent,
}: {
  doc: EmailDocument;
  blockId: BlockId;
  depth: number;
  shouldIndent: boolean;
}): string[] {
  const block = doc[blockId];
  if (block === undefined) return [];
  const padding = shouldIndent ? "  ".repeat(depth) : "";
  if (getComponentInstance(block) !== undefined) {
    return serializeUse({ doc, block, depth, shouldIndent });
  }
  const properties = { ...(block.properties as Record<string, unknown>) };
  let innerText = "";
  if (block.type === "text") {
    innerText = serializeTextDoc(properties.text as { content?: TextNodeLike[] });
    delete properties.text;
  } else {
    const innerProperty = INNER_TEXT_PROPERTY_BY_TYPE[block.type];
    if (innerProperty !== undefined && typeof properties[innerProperty] === "string") {
      innerText = escapeText(properties[innerProperty] as string);
      delete properties[innerProperty];
    }
  }
  const openTag = `${padding}<${block.type} id=${block.id}${formatAttributes(properties)}`;
  if (block.childrenIds.length === 0) {
    return [innerText === "" ? `${openTag} />` : `${openTag}>${innerText}</${block.type}>`];
  }
  return [
    `${openTag}>`,
    ...block.childrenIds.flatMap((childId) =>
      serializeBlock({ doc, blockId: childId, depth: depth + 1, shouldIndent }),
    ),
    `${padding}</${block.type}>`,
  ];
}

/*
  An instance section: <use> with only its overrides (see ./components.ts).
*/
function serializeUse({
  doc,
  block,
  depth,
  shouldIndent,
}: {
  doc: EmailDocument;
  block: Block;
  depth: number;
  shouldIndent: boolean;
}): string[] {
  const padding = shouldIndent ? "  ".repeat(depth) : "";
  const instance = getComponentInstance(block)!;
  const { attributes, texts } = splitInstanceOverrides({
    definition: getDefinitions(doc)[instance.componentId],
    overrides: instance.overrides,
  });
  const openTag = `${padding}<${USE_TAG} id=${block.id} ${COMPONENT_TAG}=${instance.componentId}${formatAttributes(
    Object.fromEntries(attributes),
  )}`;
  if (texts.length === 0) return [`${openTag} />`];
  const childPadding = shouldIndent ? "  ".repeat(depth + 1) : "";
  return [
    `${openTag}>`,
    ...texts.map(
      ([childId, text]) =>
        `${childPadding}<text ${TEXT_OVERRIDE_REF}=${childId}>${serializeTextDoc(text as { content?: TextNodeLike[] })}</text>`,
    ),
    `${padding}</${USE_TAG}>`,
  ];
}

/*
  Every component definition, shown once before the sections.
*/
export function serializeComponents({
  doc,
  depth,
  shouldIndent,
}: {
  doc: EmailDocument;
  depth: number;
  shouldIndent: boolean;
}): string[] {
  const padding = shouldIndent ? "  ".repeat(depth) : "";
  return Object.entries(getDefinitions(doc)).flatMap(([componentId, definition]) => [
    `${padding}<${COMPONENT_TAG} id=${componentId} name=${formatAttributeValue(definition.name)}>`,
    ...serializeBlock({ doc: definition.blocks, blockId: definition.rootId, depth: depth + 1, shouldIndent }),
    `${padding}</${COMPONENT_TAG}>`,
  ]);
}

const WEB_FONT_TAG = "webfont";
const WEB_FONT_FIELDS = ["family", "url", "weight", "style"] as const;

/*
  The whole document as markup.
*/
export function toMarkup(doc: EmailDocument, options: ToMarkupOptions = {}): string {
  const shouldIndent = options.shouldIndent ?? true;
  const root = doc[ROOT_BLOCK_ID];
  const globals =
    root?.type === "root" ? ((root.properties.globals ?? {}) as Record<string, unknown>) : {};
  const webFonts = root?.type === "root" ? ((root.properties as { webFonts?: Record<string, unknown>[] }).webFonts ?? []) : [];
  const fontPadding = shouldIndent ? "  " : "";
  const lines = [
    `<email${formatAttributes(globals)}>`,
    /*
      Brand web fonts the email loads, one tag each, ahead of the sections.
    */
    ...webFonts.map((font) => `${fontPadding}<${WEB_FONT_TAG}${formatAttributes(font)}></${WEB_FONT_TAG}>`),
    ...(getHasComponents(doc) ? serializeComponents({ doc, depth: 1, shouldIndent }) : []),
    ...(root?.childrenIds ?? []).flatMap((sectionId) =>
      serializeBlock({ doc, blockId: sectionId, depth: 1, shouldIndent }),
    ),
    "</email>",
  ];
  return lines.join(shouldIndent ? "\n" : "");
}

/*
  One block and its subtree as markup.
*/
export function blockToMarkup(doc: EmailDocument, blockId: BlockId): string {
  if (blockId === ROOT_BLOCK_ID) return toMarkup(doc);
  return serializeBlock({ doc, blockId, depth: 0, shouldIndent: true }).join("\n");
}

/*
  ---------------------------------------------------------------------------
  Parse
  ---------------------------------------------------------------------------
*/

interface ParsedText {
  type: "text";
  data: string;
}

interface ParsedElement {
  type: "tag" | "script" | "style";
  name: string;
  attribs: Record<string, string>;
  children: ParsedNode[];
}

type ParsedNode = ParsedText | ParsedElement | { type: "comment" | "directive" | "cdata" };

export class MarkupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MarkupError";
  }
}

function parseFragment(source: string): ParsedNode[] {
  /*
    xmlMode keeps tag and attribute names case-sensitive (paddingTop, not
    paddingtop) and lets a block tag be self-closing.
  */
  const parsed = parseDocument(source, { xmlMode: true, decodeEntities: false });
  return parsed.children as unknown as ParsedNode[];
}

function isElement(node: ParsedNode): node is ParsedElement {
  return node.type === "tag";
}

/*
  Entities are decoded HERE, after whitespace has been judged on the raw
  text (see escapeText): HTML's named entities (&nbsp; &mdash; …) and
  numeric ones alike.
*/
function decodeText(raw: string): string {
  return decodeHTML(raw);
}

/*
  A raw text node that is only whitespace with a newline in it is
  formatting between tags.
*/
function isIgnorableWhitespace(node: ParsedNode): boolean {
  return node.type === "text" && node.data.trim() === "" && node.data.includes("\n");
}

/*
  Formatting newlines (and the indentation after them) at the very start
  or end of an element's text.
*/
function trimFormattingEdges({ raw, isFirst, isLast }: { raw: string; isFirst: boolean; isLast: boolean }): string {
  let trimmed = raw;
  if (isFirst) trimmed = trimmed.replace(/^[ \t]*\r?\n\s*/, "");
  if (isLast) trimmed = trimmed.replace(/\s*\r?\n[ \t]*$/, "");
  return trimmed;
}

function readTypedAttributes({
  attribs,
  kinds,
  skip,
}: {
  attribs: Record<string, string>;
  kinds: ReadonlyMap<string, string> | undefined;
  skip?: ReadonlySet<string>;
}): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [name, rawValue] of Object.entries(attribs)) {
    if (skip?.has(name)) continue;
    values[name] = parseAttributeValue({
      rawValue: decodeText(rawValue),
      kind: kinds?.get(name) as "number" | "boolean" | "string" | "object" | undefined,
    });
  }
  return values;
}

function readRawInnerText(element: ParsedElement): string {
  return element.children
    .map((child) => {
      if (child.type === "text") return child.data;
      if (isElement(child)) return child.name === "br" ? "&#10;" : readRawInnerText(child);
      return "";
    })
    .join("");
}

/*
  A leaf's inner text (button label, link text, code). Formatting newlines
  at the edges are dropped; a code block keeps every raw newline inside,
  because a model writing code writes real line breaks.
*/
function readInnerText({ element, isCode }: { element: ParsedElement; isCode: boolean }): string {
  const raw = readRawInnerText(element);
  if (isCode) return decodeText(raw.replace(/^\r?\n/, "").replace(/\r?\n[ \t]*$/, ""));
  return decodeText(trimFormattingEdges({ raw, isFirst: true, isLast: true }));
}

interface MarkLike {
  type: string;
  attrs?: Record<string, unknown>;
}

function parseInline({
  nodes,
  marks,
  isOutermost = false,
}: {
  nodes: readonly ParsedNode[];
  marks: readonly MarkLike[];
  isOutermost?: boolean;
}): Record<string, unknown>[] {
  const runs: Record<string, unknown>[] = [];
  for (const [position, node] of nodes.entries()) {
    if (node.type === "text") {
      if (node.data === "" || isIgnorableWhitespace(node)) continue;
      const raw = isOutermost
        ? trimFormattingEdges({ raw: node.data, isFirst: position === 0, isLast: position === nodes.length - 1 })
        : node.data;
      if (raw === "") continue;
      runs.push({ type: "text", text: decodeText(raw), ...(marks.length > 0 ? { marks: [...marks] } : {}) });
      continue;
    }
    if (!isElement(node)) continue;
    if (node.name === "br") {
      runs.push({ type: "hardBreak" });
      continue;
    }
    const markType = MARK_TYPE_BY_TAG[node.name];
    if (markType === undefined) {
      /*
        An unknown inline tag keeps its words and drops only the tag, the
        same forgiving read a browser gives unknown markup.
      */
      runs.push(...parseInline({ nodes: node.children, marks }));
      continue;
    }
    const attrs = readTypedAttributes({ attribs: node.attribs, kinds: MARK_ATTR_KINDS.get(markType) });
    const mark: MarkLike = Object.keys(attrs).length > 0 ? { type: markType, attrs } : { type: markType };
    runs.push(...parseInline({ nodes: node.children, marks: [...marks, mark] }));
  }
  return runs;
}

const HEADING_TAG = /^h([1-6])$/;

function parseTextDoc(nodes: readonly ParsedNode[]): Record<string, unknown> {
  const content: Record<string, unknown>[] = [];
  let looseRuns: ParsedNode[] = [];
  const flushLooseRuns = () => {
    const runs = parseInline({ nodes: looseRuns, marks: [], isOutermost: true });
    if (runs.length > 0) content.push({ type: "paragraph", content: runs });
    looseRuns = [];
  };
  for (const node of nodes) {
    if (isIgnorableWhitespace(node)) continue;
    const headingMatch = isElement(node) ? HEADING_TAG.exec(node.name) : null;
    if (isElement(node) && (node.name === "p" || headingMatch !== null)) {
      flushLooseRuns();
      const attrs: Record<string, unknown> = readTypedAttributes({
        attribs: node.attribs,
        kinds: new Map([["textAlign", "string"]]),
      });
      const isHeading = headingMatch !== null;
      const nodeAttrs = isHeading
        ? { level: Math.min(Number(headingMatch[1]), 3), ...attrs }
        : attrs;
      const runs = parseInline({ nodes: node.children, marks: [], isOutermost: true });
      content.push({
        type: isHeading ? "heading" : "paragraph",
        ...(Object.keys(nodeAttrs).length > 0 ? { attrs: nodeAttrs } : {}),
        ...(runs.length > 0 ? { content: runs } : {}),
      });
      continue;
    }
    looseRuns.push(node);
  }
  flushLooseRuns();
  return { type: "doc", content: content.length > 0 ? content : [{ type: "paragraph" }] };
}

export interface ParsedBlocks {
  /*
    Ids of the top-level blocks the fragment held, in order.
  */
  topLevelIds: BlockId[];
  /*
    Every parsed block keyed by id, parentIds set within the fragment (a
    top-level block's parentId is the `parentId` passed in).
  */
  blocks: Record<BlockId, Block>;
}

/*
  Parse a fragment of block markup (one or more block tags with their
  subtrees). Tags without an id get a fresh one, unique against `takenIds`.
*/
export function parseBlocks({
  source,
  parentId,
  takenIds,
  components,
}: {
  source: string;
  parentId: BlockId;
  takenIds: ReadonlySet<BlockId>;
  /*
    The document's component definitions, so a <use> tag can be read.
  */
  components?: ComponentDefinitions;
}): ParsedBlocks {
  return readBlockElements({ elements: parseFragment(source).filter(isElement), parentId, takenIds, components });
}

/*
  A <use> tag as an instance section.
*/
function readUseElement({
  element,
  id,
  blockParentId,
  components,
}: {
  element: ParsedElement;
  id: BlockId;
  blockParentId: BlockId;
  components: ComponentDefinitions;
}): Block {
  const componentId = element.attribs[COMPONENT_TAG];
  if (componentId === undefined || componentId === "") {
    throw new MarkupError(`<${USE_TAG}> needs ${COMPONENT_TAG}=<component id>.`);
  }
  const definition: ComponentDefinition | undefined = components[componentId];
  if (definition === undefined) {
    const known = Object.keys(components);
    throw new MarkupError(
      `No component has the id ${componentId}.${known.length === 0 ? "" : ` Components: ${known.join(", ")}.`}`,
    );
  }
  const texts: [BlockId, unknown][] = [];
  for (const child of element.children.filter(isElement)) {
    const ref = child.attribs[TEXT_OVERRIDE_REF];
    if (child.name !== "text" || ref === undefined) {
      throw new MarkupError(
        `Inside <${USE_TAG}> only <text ${TEXT_OVERRIDE_REF}=<child id>>…</text> overrides are allowed; write other overrides as <childId>.<property>=value.`,
      );
    }
    texts.push([ref, parseTextDoc(child.children)]);
  }
  const attributes = Object.fromEntries(
    Object.entries(element.attribs).map(([name, rawValue]) => [name, decodeText(rawValue)]),
  );
  return {
    id,
    type: "section",
    parentId: blockParentId,
    childrenIds: [],
    properties: {
      instance: {
        componentId,
        overrides: readInstanceOverrides({ attributes, texts, definition, parseValue: parseAttributeValue }),
      },
    },
  } as unknown as Block;
}

function readBlockElements({
  elements,
  parentId,
  takenIds,
  components = {},
}: {
  elements: readonly ParsedElement[];
  parentId: BlockId;
  takenIds: ReadonlySet<BlockId>;
  components?: ComponentDefinitions;
}): ParsedBlocks {
  const usedIds = new Set(takenIds);
  const blocks: Record<BlockId, Block> = {};

  const readBlock = ({ element, blockParentId }: { element: ParsedElement; blockParentId: BlockId }): BlockId => {
    const blockType = element.name;
    if (blockType === USE_TAG) {
      let id = element.attribs.id;
      if (id === undefined || id === "") {
        do {
          id = generateBlockId("section");
        } while (usedIds.has(id));
      } else if (usedIds.has(id)) {
        throw new MarkupError(`The id ${id} is already in use. Leave id off new blocks and one is made for you.`);
      }
      usedIds.add(id);
      blocks[id] = readUseElement({ element, id, blockParentId, components });
      return id;
    }
    if (!BLOCK_TAGS.has(blockType) || blockType === "root") {
      throw new MarkupError(
        `<${blockType}> is not a block. Blocks are: ${[...BLOCK_TAGS].filter((tag) => tag !== "root").join(", ")}.`,
      );
    }
    const givenId = element.attribs.id;
    let id = givenId;
    if (id === undefined || id === "") {
      do {
        id = generateBlockId(blockType as BlockType);
      } while (usedIds.has(id));
    } else if (usedIds.has(id)) {
      throw new MarkupError(`The id ${id} is already in use. Leave id off new blocks and one is made for you.`);
    }
    usedIds.add(id);

    const properties = readTypedAttributes({
      attribs: element.attribs,
      kinds: PROPERTY_KINDS_BY_BLOCK_TYPE.get(blockType),
      skip: new Set(["id"]),
    });
    const childElements = element.children.filter(isElement);
    const childrenIds: BlockId[] = [];
    if (blockType === "text") {
      properties.text = parseTextDoc(element.children);
    } else if (INNER_TEXT_PROPERTY_BY_TYPE[blockType] !== undefined) {
      const innerText = readInnerText({ element, isCode: blockType === "code" });
      if (innerText !== "") properties[INNER_TEXT_PROPERTY_BY_TYPE[blockType]!] = innerText;
    } else {
      for (const child of childElements) {
        childrenIds.push(readBlock({ element: child, blockParentId: id }));
      }
    }
    blocks[id] = {
      id,
      type: blockType,
      parentId: blockParentId,
      childrenIds,
      properties,
    } as unknown as Block;
    return id;
  };

  const topLevelIds = elements.map((element) => readBlock({ element, blockParentId: parentId }));
  if (topLevelIds.length === 0) {
    throw new MarkupError("Expected at least one block tag, such as <text>…</text> or <section>…</section>.");
  }
  return { topLevelIds, blocks };
}

/*
  Parse a whole <email> document back into the flat map.
*/
export function fromMarkup(source: string): EmailDocument {
  const emailElement = parseFragment(source).filter(isElement).find((node) => node.name === "email");
  if (emailElement === undefined) throw new MarkupError("Expected an <email> root tag.");
  const globals = readTypedAttributes({ attribs: emailElement.attribs, kinds: GLOBAL_STYLE_KINDS });
  const allElements = emailElement.children.filter(isElement);
  const components = readComponentElements(allElements.filter((element) => element.name === COMPONENT_TAG));
  const webFonts = allElements
    .filter((element) => element.name === WEB_FONT_TAG)
    .map((element) =>
      Object.fromEntries(
        WEB_FONT_FIELDS.flatMap((field) => (element.attribs[field] === undefined ? [] : [[field, decodeText(element.attribs[field]!)]])),
      ),
    );
  const sectionElements = allElements.filter((element) => element.name !== COMPONENT_TAG && element.name !== WEB_FONT_TAG);
  const doc: EmailDocument = {};
  const { topLevelIds, blocks } =
    sectionElements.length === 0
      ? { topLevelIds: [], blocks: {} }
      : readBlockElements({
          elements: sectionElements,
          parentId: ROOT_BLOCK_ID,
          takenIds: new Set([ROOT_BLOCK_ID]),
          components,
        });
  doc[ROOT_BLOCK_ID] = {
    id: ROOT_BLOCK_ID,
    type: "root",
    parentId: null,
    childrenIds: topLevelIds,
    properties: {
      globals,
      ...(webFonts.length === 0 ? {} : { webFonts }),
      ...(Object.keys(components).length === 0 ? {} : { components }),
    },
  } as unknown as Block;
  Object.assign(doc, blocks);
  return doc;
}

/*
  <component id=… name=…><section …>…</section></component> elements as
  definitions. Their blocks are a namespace of their own.
*/
function readComponentElements(elements: readonly ParsedElement[]): ComponentDefinitions {
  const components: ComponentDefinitions = {};
  for (const element of elements) {
    const componentId = element.attribs.id;
    const sections = element.children.filter(isElement);
    if (componentId === undefined || sections.length !== 1 || sections[0]!.name !== "section") {
      throw new MarkupError(`A <${COMPONENT_TAG}> needs an id and exactly one <section> inside.`);
    }
    const { topLevelIds, blocks } = readBlockElements({
      elements: sections,
      parentId: ROOT_BLOCK_ID,
      takenIds: new Set([ROOT_BLOCK_ID]),
    });
    components[componentId] = {
      name: decodeText(element.attribs.name ?? componentId),
      rootId: topLevelIds[0]!,
      blocks,
    };
  }
  return components;
}

/*
  Parse just a rich-text body (<h1>…</h1><p>…</p>) into a text doc.
*/
export function parseTextBody(source: string): Record<string, unknown> {
  return parseTextDoc(parseFragment(source));
}

/*
  Parse `name=value` pairs (the `set` and `theme` edit lines).
*/
export function parseAttributeList(source: string): Record<string, string> {
  const element = parseFragment(`<x ${source} />`).find(isElement);
  return element?.attribs ?? {};
}
