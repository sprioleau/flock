import { ROOT_BLOCK_ID, type Block, type BlockType, type EmailDocument } from "@flock/email-sdk";
import { decodeHTML } from "entities";
import { parseDocument } from "htmlparser2";
import { COMPONENT_TAG, PATH_SEPARATOR, TEXT_OVERRIDE_REF, USE_TAG, resolveAddress } from "../components";
import { compileEditScript, splitEditScript } from "../edit-script";
import { formatAttributeValue, fromMarkup, parseAttributeList, parseTextBody, serializeTextDoc } from "../markup";
import { allocateIdForWrittenId, isLevel1IdForType, resolveAliasReference } from "./aliases";
import { resolveAssetReference } from "./assets";
import {
  BACKGROUND_IMAGE_NAMES,
  BACKGROUND_IMAGE_SHORTHAND,
  GUTTER_SHORTHAND,
  OVERLAY_SHORTHAND,
  PADDING_NAMES,
  PADDING_SHORTHAND,
  THEME_GROUPS,
  expandBackgroundImageShorthand,
  expandBoxShorthand,
  expandOverlayShorthand,
} from "./shorthand";
import { applyTextRunStyle, liftTextRunStyle, type TextDocLike, type TextRunStyle } from "./text-runs";
import type { MarkupLevel2Context } from "./view";

/*
  Level 2 → level 1.

  Everything the model writes against a level 2 view is turned back into an
  ordinary level 1 edit script: aliases become stored ids, handles become
  URLs, s=<style> becomes the style's attributes, pad= and bgimg= become the
  properties they stand for, and the text-wide fontSize, fontFamily and bold
  become the spans and marks level 1 writes. The level 1 compiler then does
  everything else, so level 2 adds no second way to change a document: a
  level 2 script and the level 1 script it translates to compile to the same
  operations by construction.

  Long forms always pass through untouched: a stored id, a full URL,
  paddingTop=, a <text> with <h1> inside. A model that writes level 1 at
  level 2 still works.

  The translation never throws. What it cannot read it leaves as written,
  and the level 1 compiler reports the problem the way it reports any other,
  except the two mistakes only level 2 can make (an unknown style name or
  handle), which are reported here with the names that exist.
*/

export interface TranslateLevel2Result {
  script: string;
  /*
    Level 2 mistakes the level 1 compiler could not explain (an unknown
    style or handle). Empty when the script translated cleanly.
  */
  problems: string[];
}

type Attribute = [name: string, value: string];

interface TranslateState {
  context: MarkupLevel2Context;
  problems: string[];
  /*
    The document the current command applies to. Unset when expanding a
    whole view, where every id already names a block.
  */
  doc?: EmailDocument;
  /*
    Ids the model gave new blocks (g821) and the stored ids they became.
  */
  newIdsByWritten?: Map<string, string>;
}

const TEXT_RUN_PSEUDO_NAMES: ReadonlySet<string> = new Set(["fontSize", "fontFamily", "bold"]);
const SINGLE_NODE_TAGS: ReadonlySet<string> = new Set(["h1", "h2", "h3", "p"]);
const BLOCK_TAG_NAMES: ReadonlySet<string> = new Set([
  "section",
  "row",
  "column",
  "text",
  "button",
  "image",
  "divider",
  "link",
  "code",
  "spacer",
]);

function resolveId({ ref, state }: { ref: string; state: TranslateState }): string {
  return (
    resolveAliasReference({ aliases: state.context.aliases, ref, doc: state.doc }) ??
    state.newIdsByWritten?.get(ref) ??
    ref
  );
}

/*
  Before a fragment is expanded: every id the model wrote for a NEW block
  that the level 1 compiler would reject (g821, hero) gets a stored id of
  the block's type, so the fragment compiles and later lines (and later
  calls sharing newIdsByWritten) can still name the block as written. A
  gutter=<id> names the spacer it creates, so it counts too.
*/
function assignNewBlockIds({ nodes, state }: { nodes: readonly IndexedNode[]; state: TranslateState }): void {
  const { doc, newIdsByWritten } = state;
  if (doc === undefined || newIdsByWritten === undefined) return;
  const assign = (writtenId: string, blockType: BlockType) => {
    if (writtenId === "" || writtenId === "true") return;
    const resolved = resolveId({ ref: writtenId, state });
    if (doc[resolved] !== undefined || isLevel1IdForType({ id: resolved, blockType })) return;
    const taken = new Set(newIdsByWritten.values());
    newIdsByWritten.set(
      writtenId,
      allocateIdForWrittenId({ blockType, writtenId, isTaken: (id) => doc[id] !== undefined || taken.has(id) }),
    );
  };
  for (const node of nodes) {
    if (node.type !== "tag") continue;
    const tagName = node.name ?? "";
    const blockType = (SINGLE_NODE_TAGS.has(tagName) ? "text" : tagName) as BlockType;
    const attributes = node.attribs ?? {};
    if (attributes.id !== undefined && BLOCK_TAG_NAMES.has(blockType)) assign(decodeHTML(attributes.id), blockType);
    if (blockType === "column" && attributes[GUTTER_SHORTHAND] !== undefined) {
      assign(decodeHTML(attributes[GUTTER_SHORTHAND]), "spacer");
    }
    if (blockType !== "text") assignNewBlockIds({ nodes: node.children ?? [], state });
  }
}

/*
  An address: a block ref, or <instance>/<child> and <component>/<child>
  with each part resolved.
*/
function resolveRef({ ref, state }: { ref: string; state: TranslateState }): string {
  if (!ref.includes(PATH_SEPARATOR)) return resolveId({ ref, state });
  return ref
    .split(PATH_SEPARATOR)
    .map((part) => resolveId({ ref: part, state }))
    .join(PATH_SEPARATOR);
}

/*
  An override attribute name: <child alias>.<property> → <child id>.<property>.
*/
function resolveOverrideName({ name, state }: { name: string; state: TranslateState }): string {
  const dot = name.indexOf(".");
  return dot === -1 ? name : `${resolveId({ ref: name.slice(0, dot), state })}${name.slice(dot)}`;
}

/*
  What an address names, read against the document: the block (a base
  block for <component>/<child>) and whether it is an instance or one of an
  instance's children.
*/
function readTarget({ doc, id }: { doc: EmailDocument; id: string }): {
  block: Block | undefined;
  isInstance: boolean;
  isInstanceChild: boolean;
} {
  try {
    const address = resolveAddress({ doc, ref: id });
    if (address.kind === "componentChild") return { block: address.child, isInstance: false, isInstanceChild: false };
    if (address.kind === "instanceChild") return { block: address.child, isInstance: false, isInstanceChild: true };
    if (address.kind === "instance") return { block: doc[id], isInstance: true, isInstanceChild: false };
  } catch {
    return { block: undefined, isInstance: false, isInstanceChild: false };
  }
  return { block: doc[id], isInstance: false, isInstanceChild: false };
}

function resolveValue({ value, state }: { value: string; state: TranslateState }): string {
  if (!/^(?:img|url):/.test(value)) return value;
  const resolved = resolveAssetReference({ value, assets: state.context.assets });
  if (resolved === null && !/^(?:img|url):\/\//.test(value)) {
    const handles = [...state.context.assets.prefixByHandle.keys()];
    state.problems.push(
      `${value} is not a declared asset handle${handles.length === 0 ? "" : ` (declared: ${handles.join(", ")})`}; write the full URL instead.`,
    );
  }
  return resolved ?? value;
}

function readAttributes(source: string): Attribute[] {
  return Object.entries(parseAttributeList(source)).map(([name, raw]) => [name, decodeHTML(raw)]);
}

function formatAttributes(attributes: readonly Attribute[]): string {
  return attributes.map(([name, value]) => ` ${name}=${formatAttributeValue(value)}`).join("");
}

function fontSizeToRun(value: string): string {
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) ? `${trimmed}px` : trimmed;
}

interface ExpandedAttributes {
  properties: Attribute[];
  /*
    Text-wide run styling written on the tag (text blocks only); a null
    value removes it.
  */
  runStyle: { fontSize?: string | null; fontFamily?: string | null; isBold?: boolean | null };
  /*
    Set when an attribute's value is a gutter spacer id (markup only).
  */
  gutterSpacerId?: string;
}

/*
  Expand one attribute list, in order (a later attribute wins over an
  earlier one, and a style's attributes come where s= stands).
*/
function expandAttributes({
  attributes,
  blockType,
  state,
  depth = 0,
}: {
  attributes: readonly Attribute[];
  blockType: string | undefined;
  state: TranslateState;
  depth?: number;
}): ExpandedAttributes {
  const expanded: ExpandedAttributes = { properties: [], runStyle: {} };
  const put = ([name, value]: Attribute) => {
    expanded.properties = expanded.properties.filter(([existing]) => existing !== name);
    expanded.properties.push([name, value]);
  };
  for (const [name, rawValue] of attributes) {
    if (name === "s" && depth === 0) {
      const style = state.context.stylesByName.get(rawValue);
      if (style === undefined) {
        const names = [...state.context.stylesByName.keys()];
        state.problems.push(
          `s=${rawValue} is not a declared style${names.length === 0 ? "" : ` (declared: ${names.join(", ")})`}.`,
        );
        continue;
      }
      const fromStyle = expandAttributes({
        attributes: style.attributes.map(([styleName, styleValue]) => [styleName, String(styleValue)]),
        blockType,
        state,
        depth: depth + 1,
      });
      for (const attribute of fromStyle.properties) put(attribute);
      Object.assign(expanded.runStyle, fromStyle.runStyle);
      continue;
    }
    if (name === PADDING_SHORTHAND) {
      const sides = expandBoxShorthand(rawValue);
      if (sides === null) put([name, rawValue]);
      else for (const side of PADDING_NAMES) put([side, sides[side]!]);
      continue;
    }
    if (name === BACKGROUND_IMAGE_SHORTHAND) {
      const background = expandBackgroundImageShorthand(rawValue);
      if (background === null) {
        put([name, rawValue]);
        continue;
      }
      for (const [backgroundName, backgroundValue] of Object.entries(background)) {
        put([backgroundName, resolveValue({ value: backgroundValue, state })]);
      }
      continue;
    }
    if (name === OVERLAY_SHORTHAND) {
      put(["backgroundOverlay", expandOverlayShorthand(rawValue) ?? rawValue]);
      continue;
    }
    if (name === GUTTER_SHORTHAND && blockType === "column") {
      expanded.gutterSpacerId = rawValue === "" || rawValue === "true" ? "" : resolveId({ ref: rawValue, state });
      continue;
    }
    if (blockType === "text" && TEXT_RUN_PSEUDO_NAMES.has(name)) {
      if (name === "bold") expanded.runStyle.isBold = rawValue !== "false";
      else if (name === "fontSize") expanded.runStyle.fontSize = fontSizeToRun(rawValue);
      else expanded.runStyle.fontFamily = rawValue;
      continue;
    }
    if (blockType === undefined || blockType === "root") {
      const group = THEME_GROUPS.find(([groupName]) => groupName === name);
      if (group !== undefined) {
        for (const member of group[1]) put([member, rawValue]);
        continue;
      }
    }
    put([name, resolveValue({ value: rawValue, state })]);
  }
  return expanded;
}

function getHasRunStyleChange(runStyle: ExpandedAttributes["runStyle"]): boolean {
  return Object.keys(runStyle).length > 0;
}

function mergeRunStyle({
  base,
  change,
}: {
  base: TextRunStyle;
  change: ExpandedAttributes["runStyle"];
}): TextRunStyle {
  const merged: TextRunStyle = { ...base };
  if (change.fontSize !== undefined) {
    if (change.fontSize === null) delete merged.fontSize;
    else merged.fontSize = change.fontSize;
  }
  if (change.fontFamily !== undefined) {
    if (change.fontFamily === null) delete merged.fontFamily;
    else merged.fontFamily = change.fontFamily;
  }
  if (change.isBold !== undefined) {
    if (change.isBold === true) merged.isBold = true;
    else delete merged.isBold;
  }
  return merged;
}

/*
  Resolve handles in a text body's link hrefs.
*/
function resolveTextDocHandles({ doc, state }: { doc: TextDocLike; state: TranslateState }): TextDocLike {
  return {
    ...doc,
    content: (doc.content ?? []).map((node) =>
      node.content === undefined
        ? node
        : {
            ...node,
            content: node.content.map((run) =>
              run.marks === undefined
                ? run
                : {
                    ...run,
                    marks: run.marks.map((mark) =>
                      mark.type === "link" && typeof mark.attrs?.href === "string"
                        ? { ...mark, attrs: { ...mark.attrs, href: resolveValue({ value: mark.attrs.href, state }) } }
                        : mark,
                    ),
                  },
            ),
          },
    ),
  };
}

/*
  A level 2 rich-text body, with the block's text-wide styling put back on
  every run, as a level 1 body.
*/
function translateTextBody({
  body,
  runStyle,
  blockTextColor,
  state,
}: {
  body: string;
  runStyle: TextRunStyle;
  blockTextColor: string | undefined;
  state: TranslateState;
}): string {
  const parsed = resolveTextDocHandles({ doc: parseTextBody(body) as TextDocLike, state });
  const applied = applyTextRunStyle({ doc: parsed, style: runStyle, blockTextColor });
  return serializeTextDoc(applied as Parameters<typeof serializeTextDoc>[0]);
}

function getStoredTextColor(block: Block | undefined): string | undefined {
  const value = (block?.properties as Record<string, unknown> | undefined)?.textColor;
  return typeof value === "string" ? value : undefined;
}

/*
  ---------------------------------------------------------------------------
  Markup fragments (insert, replace, whole documents)
  ---------------------------------------------------------------------------
*/

interface IndexedNode {
  type: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  children?: IndexedNode[];
  startIndex: number | null;
  endIndex: number | null;
}

function parseIndexed(source: string): IndexedNode[] {
  const parsed = parseDocument(source, {
    xmlMode: true,
    decodeEntities: false,
    withStartIndices: true,
    withEndIndices: true,
  });
  return parsed.children as unknown as IndexedNode[];
}

function rawInner({ node, source }: { node: IndexedNode; source: string }): string {
  const children = node.children ?? [];
  if (children.length === 0) return "";
  const start = children[0]!.startIndex ?? 0;
  const end = (children.at(-1)!.endIndex ?? source.length - 1) + 1;
  return source.slice(start, end);
}

function rawOf({ node, source }: { node: IndexedNode; source: string }): string {
  return source.slice(node.startIndex ?? 0, (node.endIndex ?? source.length - 1) + 1);
}

/*
  <use>: the instance id and override keys resolved, URLs expanded, and
  text overrides translated as written (they carry no lifted styling).
*/
function expandUseElement({
  node,
  source,
  state,
}: {
  node: IndexedNode;
  source: string;
  state: TranslateState;
}): string {
  const attributes = Object.entries(node.attribs ?? {}).map(([name, raw]): Attribute => {
    const value = decodeHTML(raw);
    if (name === "id") return [name, resolveId({ ref: value, state })];
    if (name === COMPONENT_TAG) return [name, value];
    return [resolveOverrideName({ name, state }), resolveValue({ value, state })];
  });
  const openTag = `<${USE_TAG}${formatAttributes(attributes)}`;
  const texts = (node.children ?? []).filter((child) => child.type === "tag");
  if (texts.length === 0) return `${openTag} />`;
  const inner = texts
    .map((child) => {
      const ref = child.attribs?.[TEXT_OVERRIDE_REF];
      if (child.name !== "text" || ref === undefined) return rawOf({ node: child, source });
      const body = translateTextBody({ body: rawInner({ node: child, source }), runStyle: {}, blockTextColor: undefined, state });
      return `<text ${TEXT_OVERRIDE_REF}=${resolveId({ ref: decodeHTML(ref), state })}>${body}</text>`;
    })
    .join("");
  return `${openTag}>${inner}</${USE_TAG}>`;
}

function expandElement({
  node,
  source,
  state,
}: {
  node: IndexedNode;
  source: string;
  state: TranslateState;
}): string {
  const tagName = node.name ?? "";
  if (tagName === USE_TAG) return expandUseElement({ node, source, state });
  const isSingleNodeText = SINGLE_NODE_TAGS.has(tagName);
  const blockType = isSingleNodeText ? "text" : tagName;
  const rawAttributes: Attribute[] = Object.entries(node.attribs ?? {}).map(([name, raw]) => [name, decodeHTML(raw)]);
  const idAttribute = rawAttributes.find(([name]) => name === "id");
  const expanded = expandAttributes({
    attributes: rawAttributes.filter(([name]) => name !== "id"),
    blockType,
    state,
  });
  const idText = idAttribute === undefined ? "" : ` id=${formatAttributeValue(resolveId({ ref: idAttribute[1], state }))}`;
  const openTag = `<${blockType}${idText}${formatAttributes(expanded.properties)}`;
  if (blockType === "text") {
    const body = isSingleNodeText ? `<${tagName}>${rawInner({ node, source })}</${tagName}>` : rawInner({ node, source });
    const textColor = expanded.properties.find(([name]) => name === "textColor")?.[1];
    /*
      Markup that names an existing block (replace, a whole view) keeps
      that block's runs following its color, which the view does not spell.
    */
    const existingId = idAttribute === undefined ? undefined : resolveId({ ref: idAttribute[1], state });
    const existingStyle = existingId === undefined ? undefined : state.context.textRunStyleByBlockId.get(existingId);
    const isColorFollowing = existingStyle?.isColorFollowingBlock === true;
    const inner = translateTextBody({
      body,
      runStyle: mergeRunStyle({ base: isColorFollowing ? { isColorFollowingBlock: true } : {}, change: expanded.runStyle }),
      blockTextColor: textColor ?? (isColorFollowing ? existingStyle?.followedColor : undefined),
      state,
    });
    return `${openTag}>${inner}</text>`;
  }
  if (expanded.gutterSpacerId !== undefined) {
    const spacerId = expanded.gutterSpacerId === "" ? "" : ` id=${formatAttributeValue(expanded.gutterSpacerId)}`;
    return `${openTag}><spacer${spacerId} height=1 /></${blockType}>`;
  }
  const children = node.children ?? [];
  if (children.length === 0) return `${openTag} />`;
  const hasBlockChildren = children.some((child) => child.type === "tag");
  if (!hasBlockChildren || ["button", "link", "code"].includes(blockType)) {
    return `${openTag}>${rawInner({ node, source })}</${blockType}>`;
  }
  return `${openTag}>${expandNodes({ nodes: children, source, state })}</${blockType}>`;
}

function expandNodes({
  nodes,
  source,
  state,
}: {
  nodes: readonly IndexedNode[];
  source: string;
  state: TranslateState;
}): string {
  return nodes
    .map((node) => (node.type === "tag" ? expandElement({ node, source, state }) : rawOf({ node, source })))
    .join("");
}

function expandMarkupFragment({ markup, state }: { markup: string; state: TranslateState }): string {
  const nodes = parseIndexed(markup);
  assignNewBlockIds({ nodes, state });
  return expandNodes({ nodes, source: markup, state });
}

/*
  A whole level 2 document view (header lines and <email>) as level 1
  markup. The header is not needed: the context carries the same styles
  and handles.
*/
export function expandLevel2Document({
  markup,
  context,
}: {
  markup: string;
  context: MarkupLevel2Context;
}): { markup: string; problems: string[] } {
  const state: TranslateState = { context, problems: [] };
  const body = markup
    .split("\n")
    .filter((line) => !/^@(?:style|asset)\s/.test(line))
    .join("\n");
  const nodes = parseIndexed(body);
  const email = nodes.find((node) => node.type === "tag" && node.name === "email");
  if (email === undefined) return { markup: body, problems: state.problems };
  const globals = expandAttributes({
    attributes: Object.entries(email.attribs ?? {}).map(([name, raw]) => [name, decodeHTML(raw)]),
    blockType: "root",
    state,
  });
  const inner = expandNodes({ nodes: email.children ?? [], source: body, state });
  return { markup: `<email${formatAttributes(globals.properties)}>${inner}</email>`, problems: state.problems };
}

/*
  Parse a level 2 document view back into the flat map.
*/
export function fromMarkupLevel2({
  markup,
  context,
}: {
  markup: string;
  context: MarkupLevel2Context;
}): EmailDocument {
  return fromMarkup(expandLevel2Document({ markup, context }).markup);
}

/*
  ---------------------------------------------------------------------------
  Commands
  ---------------------------------------------------------------------------
*/

function takeFirstWord(source: string): [string, string] {
  const match = /^(\S+)\s*([\s\S]*)$/.exec(source.trim());
  if (match === null) return ["", ""];
  return [match[1]!, match[2]!];
}

/*
  `into=<ref> at=<n>` / `before=<ref>` / `after=<ref>` / a bare parent ref,
  with refs resolved; the markup after it is returned separately.
*/
function translatePlacement({ source, state }: { source: string; state: TranslateState }): {
  head: string;
  remainder: string;
} {
  const markupStart = source.indexOf("<");
  const head = markupStart === -1 ? source : source.slice(0, markupStart);
  const remainder = markupStart === -1 ? "" : source.slice(markupStart);
  const translatedHead = head
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "")
    .map((word) => {
      const match = /^(into|before|after)=(.*)$/.exec(word);
      if (match !== null) return `${match[1]}=${resolveId({ ref: match[2]!.replace(/^["']|["']$/g, ""), state })}`;
      return word.includes("=") ? word : resolveId({ ref: word, state });
    })
    .join(" ");
  return { head: translatedHead, remainder };
}

function translateSetLike({
  verb,
  rest,
  doc,
  state,
}: {
  verb: "set" | "unset";
  rest: string;
  doc: EmailDocument;
  state: TranslateState;
}): string[] {
  const [ref, tail] = takeFirstWord(rest);
  if (verb === "set" && (ref === ROOT_BLOCK_ID || ref === "email")) {
    const expanded = expandAttributes({ attributes: readAttributes(tail), blockType: "root", state });
    return [`set ${ref}${formatAttributes(expanded.properties)}`];
  }
  const id = resolveRef({ ref, state });
  const target = readTarget({ doc, id });
  if (target.isInstance) {
    /*
      Instance overrides: child aliases in the names, handles in the values.
    */
    if (verb === "set") {
      const attributes = readAttributes(tail).map(
        ([name, value]): Attribute => [resolveOverrideName({ name, state }), resolveValue({ value, state })],
      );
      return [`set ${id}${formatAttributes(attributes)}`];
    }
    const names = tail.split(/[\s,]+/).filter(Boolean).map((name) => resolveOverrideName({ name, state }));
    return [`unset ${id} ${names.join(" ")}`];
  }
  /*
    An instance's text child keeps its words exactly as written (overrides
    carry no lifted styling), so only a base block gets its runs rewritten.
  */
  const block = target.isInstanceChild && target.block?.type === "text" ? undefined : target.block;
  if (verb === "set") {
    const expanded = expandAttributes({ attributes: readAttributes(tail), blockType: target.block?.type, state });
    const lines = expanded.properties.length === 0 && block?.type === "text" ? [] : [`set ${id}${formatAttributes(expanded.properties)}`];
    if (block?.type === "text") {
      const newTextColor = expanded.properties.find(([name]) => name === "textColor")?.[1];
      lines.push(
        ...rewriteTextRuns({
          block,
          ref: id,
          change: expanded.runStyle,
          newTextColor: newTextColor ?? getStoredTextColor(block),
          isTextColorChanged: newTextColor !== undefined && newTextColor !== getStoredTextColor(block),
        }),
      );
    }
    return lines.length === 0 ? [`set ${id}`] : lines;
  }
  /*
    unset: shorthand names stand for what they expand to.
  */
  const names = tail.split(/[\s,]+/).filter(Boolean);
  const longNames: string[] = [];
  const runChange: ExpandedAttributes["runStyle"] = {};
  for (const name of names) {
    if (name === PADDING_SHORTHAND) longNames.push(...PADDING_NAMES);
    else if (name === BACKGROUND_IMAGE_SHORTHAND) longNames.push(...BACKGROUND_IMAGE_NAMES);
    else if (name === OVERLAY_SHORTHAND) longNames.push("backgroundOverlay");
    else if (block?.type === "text" && name === "bold") runChange.isBold = null;
    else if (block?.type === "text" && name === "fontSize") runChange.fontSize = null;
    else if (block?.type === "text" && name === "fontFamily") runChange.fontFamily = null;
    else if (name === "s") {
      /*
        Unsetting the style removes what it stands for on this block.
      */
      const styleName = state.context.styleNameByBlockId.get(target.block?.id ?? id);
      const style = styleName === undefined ? undefined : state.context.stylesByName.get(styleName);
      for (const [styleAttribute] of style?.attributes ?? []) {
        if (styleAttribute === PADDING_SHORTHAND) longNames.push(...PADDING_NAMES);
        else if (block?.type === "text" && styleAttribute === "bold") runChange.isBold = null;
        else if (block?.type === "text" && styleAttribute === "fontSize") runChange.fontSize = null;
        else if (block?.type === "text" && styleAttribute === "fontFamily") runChange.fontFamily = null;
        else longNames.push(styleAttribute);
      }
    } else longNames.push(name);
  }
  const lines = longNames.length === 0 ? [] : [`unset ${id} ${longNames.join(" ")}`];
  if (block?.type === "text") {
    const isTextColorUnset = longNames.includes("textColor") && getStoredTextColor(block) !== undefined;
    lines.push(
      ...rewriteTextRuns({
        block,
        ref: id,
        change: runChange,
        newTextColor: isTextColorUnset ? undefined : getStoredTextColor(block),
        isTextColorChanged: isTextColorUnset,
      }),
    );
  }
  return lines.length === 0 ? [`unset ${id} ${names.join(" ")}`] : lines;
}

/*
  The `text` line that a change to text-wide styling (or to the block color
  its runs follow) needs, or nothing when the runs stay as they are.
*/
function rewriteTextRuns({
  block,
  ref,
  change,
  newTextColor,
  isTextColorChanged,
}: {
  block: Block;
  /*
    How the script names the block (a stored id or <component>/<child>).
  */
  ref: string;
  change: ExpandedAttributes["runStyle"];
  newTextColor: string | undefined;
  isTextColorChanged: boolean;
}): string[] {
  const oldTextColor = getStoredTextColor(block);
  const { style, doc: stripped } = liftTextRunStyle({
    doc: (block.properties as { text: TextDocLike }).text,
    blockTextColor: oldTextColor,
  });
  const isRecoloring = isTextColorChanged && style.isColorFollowingBlock === true;
  if (!getHasRunStyleChange(change) && !isRecoloring) return [];
  const merged = mergeRunStyle({ base: style, change });
  if (newTextColor === undefined) delete merged.isColorFollowingBlock;
  const applied = applyTextRunStyle({ doc: stripped, style: merged, blockTextColor: newTextColor });
  return [`text ${ref} ${serializeTextDoc(applied as Parameters<typeof serializeTextDoc>[0])}`];
}

function translateCommand({
  verb,
  rest,
  doc,
  state,
}: {
  verb: string;
  rest: string;
  doc: EmailDocument;
  state: TranslateState;
}): string[] {
  switch (verb) {
    case "set":
    case "unset":
      return translateSetLike({ verb, rest, doc, state });
    case "theme": {
      const expanded = expandAttributes({ attributes: readAttributes(rest), blockType: "root", state });
      return [`theme${formatAttributes(expanded.properties)}`];
    }
    case "text": {
      const [ref, body] = takeFirstWord(rest);
      const id = resolveRef({ ref, state });
      const target = readTarget({ doc, id });
      if (target.isInstanceChild) {
        return [`text ${id} ${translateTextBody({ body, runStyle: {}, blockTextColor: undefined, state })}`];
      }
      const block = target.block;
      if (block?.type !== "text") return [`text ${id} ${body}`];
      const blockTextColor = getStoredTextColor(block);
      const { style } = liftTextRunStyle({ doc: (block.properties as { text: TextDocLike }).text, blockTextColor });
      return [`text ${id} ${translateTextBody({ body, runStyle: style, blockTextColor, state })}`];
    }
    case "insert": {
      const { head, remainder } = translatePlacement({ source: rest, state });
      return [`insert ${head} ${expandMarkupFragment({ markup: remainder, state })}`];
    }
    case "replace": {
      const [ref, markup] = takeFirstWord(rest);
      return [`replace ${resolveId({ ref, state })} ${expandMarkupFragment({ markup, state })}`];
    }
    case "remove":
    case "detach":
    case "component": {
      const [ref, tail] = takeFirstWord(rest);
      return [`${verb} ${resolveRef({ ref, state })}${tail === "" ? "" : ` ${tail}`}`];
    }
    case "move": {
      const [ref, where] = takeFirstWord(rest);
      return [`move ${resolveId({ ref, state })} ${translatePlacement({ source: where, state }).head}`];
    }
    default:
      return [`${verb} ${rest}`];
  }
}

/*
  Translate a level 2 script to level 1. Each command is translated
  against the document as the commands before it left it (compiled on a
  scratch copy), so a `text` line after a `set fontSize` sees the new size.
*/
export function translateLevel2Script({
  doc,
  script,
  context,
  newIdsByWritten = new Map(),
}: {
  doc: EmailDocument;
  script: string;
  context: MarkupLevel2Context;
  /*
    Pass the same map to every call of one response, so a call can name a
    block an earlier call inserted under an id of the model's own making.
  */
  newIdsByWritten?: Map<string, string>;
}): TranslateLevel2Result {
  const state: TranslateState = { context, problems: [], newIdsByWritten };
  let commands: ReturnType<typeof splitEditScript>;
  try {
    commands = splitEditScript(script);
  } catch {
    return { script, problems: [] };
  }
  let currentDoc = doc;
  const translated: string[] = [];
  for (const command of commands) {
    let lines: string[];
    state.doc = currentDoc;
    try {
      lines = translateCommand({ verb: command.verb, rest: command.rest, doc: currentDoc, state });
    } catch {
      lines = [`${command.verb} ${command.rest}`];
    }
    translated.push(...lines);
    const compiled = compileEditScript({ doc: currentDoc, script: lines.join("\n") });
    if (compiled.isOk) currentDoc = compiled.doc;
  }
  return { script: translated.join("\n"), problems: state.problems };
}

/*
  Compile a level 2 script against a document: translate, then compile as
  level 1.
*/
export function compileEditScriptLevel2({
  doc,
  script,
  context,
}: {
  doc: EmailDocument;
  script: string;
  context: MarkupLevel2Context;
}): ReturnType<typeof compileEditScript> {
  return compileEditScript({ doc, script: translateLevel2Script({ doc, script, context }).script });
}
