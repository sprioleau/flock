import {
  DEFAULT_GLOBAL_STYLES,
  ROOT_BLOCK_ID,
  getComponentInstance,
  getHasComponents,
  type Block,
  type BlockId,
  type EmailDocument,
} from "@flock/email-sdk";
import {
  COMPONENT_TAG,
  TEXT_OVERRIDE_REF,
  USE_TAG,
  getDefinitions,
  splitInstanceOverrides,
} from "../components";
import {
  INNER_TEXT_PROPERTY_BY_TYPE,
  escapeText,
  formatAttributeValue,
  serializeTextDoc,
} from "../markup";
import { buildIdAliases, type IdAliases } from "./aliases";
import { buildAssetTable, getAssetKind, toAssetReference, type AssetTable } from "./assets";
import {
  buildRenderContexts,
  getOmittablePropertyNames,
  resolveRenderedStyles,
  type BlockRenderContext,
} from "./defaults";
import {
  BACKGROUND_IMAGE_NAMES,
  BACKGROUND_IMAGE_SHORTHAND,
  OVERLAY_SHORTHAND,
  formatBoxShorthand,
  getGutterSpacerId,
  GUTTER_SHORTHAND,
  PADDING_NAMES,
  PADDING_SHORTHAND,
  THEME_GROUPS,
} from "./shorthand";
import { getIsTextRunStyleEmpty, liftTextRunStyle, type TextDocLike, type TextRunStyle } from "./text-runs";

/*
  Level 2 markup: the same block tree as level 1, spelled for fewer tokens.

    @style h1 textAlign=center textColor=#ffffff lineHeight=1.05 fontSize=52
    @asset img:logo https://flockto.email/demo-brands/starbucks/logo.svg
    <email font="Helvetica, Arial, sans-serif" headingColor=#006242 …>
      <section id=s311 pad="128 0 120" …>
        <text id=t427 s=h1 pad="0 48 18"><h1>It's a great day for coffee.</h1></text>

  Six techniques, each exactly reversible by the level 2 translator
  (translate.ts), which turns anything written against this view back into
  a level 1 edit script:
  1. theme defaults by omission (defaults.ts) and a compact theme line;
  2. named styles: attribute bundles shared by two or more blocks are
     declared once (@style) and referenced with s=<name>;
  3. box shorthand: pad="t r b l" (CSS order and short forms);
  4. text-wide run styling lifted onto the text tag (text-runs.ts);
  5. short stable block ids (aliases.ts);
  6. asset handles for repeated URLs (assets.ts).

  The view is a pure function of the document, so the server can rebuild
  the exact context the model saw from the same document at any time.
*/

/*
  Attributes that may be bundled into a named style, per block type. Content
  (src, alt, href, widths, roles) and padding stay on the block.
*/
const STYLE_ATTRIBUTES_BY_TYPE: Readonly<Record<string, readonly string[]>> = {
  text: [
    "textAlign",
    "textColor",
    "backgroundColor",
    "letterSpacing",
    "lineHeight",
    "textTransform",
    "fontSize",
    "fontFamily",
    "bold",
  ],
  button: [
    "backgroundColor",
    "textColor",
    "borderRadius",
    "borderSize",
    "borderColor",
    "borderStyle",
    "horizontalPadding",
    "verticalPadding",
    "fontFamily",
    "fontSize",
    "fontWeight",
    "letterSpacing",
    "align",
  ],
  link: ["textColor", "fontFamily", "fontSize", "isUnderlined", "align"],
  column: ["widthPercent", "verticalAlign", "backgroundColor"],
  divider: ["color", "thickness"],
};

const STYLE_NAME_BY_TYPE: Readonly<Record<string, string>> = {
  button: "btn",
  link: "a",
  column: "col",
  divider: "hr",
};

const MIN_STYLE_ATTRIBUTES = 2;

export interface NamedStyle {
  name: string;
  blockType: string;
  attributes: ReadonlyArray<readonly [string, unknown]>;
}

/*
  Everything a level 2 view was built from. A pure function of the
  document: the server rebuilds it to translate what the model wrote.
*/
export interface MarkupLevel2Context {
  aliases: IdAliases;
  assets: AssetTable;
  stylesByName: ReadonlyMap<string, NamedStyle>;
  /*
    Lifted text-wide run styling per text block.
  */
  textRunStyleByBlockId: ReadonlyMap<BlockId, TextRunStyle>;
  /*
    The style each block is shown with (s=…).
  */
  styleNameByBlockId: ReadonlyMap<BlockId, string>;
}

interface BlockView {
  block: Block;
  /*
    Level 2 attributes before style extraction, in print order.
  */
  attributes: [string, unknown][];
  inner: string;
}

/*
  Level 2 also leaves handles (img:logo) unquoted.
*/
function formatLevel2Value(value: unknown): string {
  return typeof value === "string" && /^[#\w.%:-][#\w.%:/-]*$/.test(value) && !value.endsWith("/")
    ? value
    : formatAttributeValue(value);
}

export function formatAttributeList(attributes: ReadonlyArray<readonly [string, unknown]>): string {
  return attributes
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => (value === true && name === "bold" ? " bold" : ` ${name}=${formatLevel2Value(value)}`))
    .join("");
}

function toHandle({ name, value, assets }: { name: string; value: unknown; assets: AssetTable }): unknown {
  if (typeof value !== "string" || !URL_ATTRIBUTE_NAMES.has(name)) return value;
  return toAssetReference({ url: value, assets, kind: getAssetKind(name) });
}

const URL_ATTRIBUTE_NAMES: ReadonlySet<string> = new Set(["src", "href", "backgroundImageUrl"]);

function replaceLinkHrefs({ doc, assets }: { doc: TextDocLike; assets: AssetTable }): TextDocLike {
  return {
    ...doc,
    content: (doc.content ?? []).map((node) => ({
      ...node,
      ...(node.content === undefined
        ? {}
        : {
            content: node.content.map((run) =>
              run.marks === undefined
                ? run
                : {
                    ...run,
                    marks: run.marks.map((mark) =>
                      mark.type === "link" && typeof mark.attrs?.href === "string"
                        ? { ...mark, attrs: { ...mark.attrs, href: toHandle({ name: "href", value: mark.attrs.href, assets }) } }
                        : mark,
                    ),
                  },
            ),
          }),
    })),
  };
}

function fontSizeNumber(fontSize: string): number {
  return Number(fontSize.replace(/px$/, ""));
}

function buildBlockView({
  block,
  context,
  assets,
  textRunStyleByBlockId,
}: {
  block: Block;
  context: BlockRenderContext | undefined;
  assets: AssetTable;
  textRunStyleByBlockId: Map<BlockId, TextRunStyle>;
}): BlockView {
  const properties = { ...(block.properties as Record<string, unknown>) };
  let inner = "";
  const lifted: [string, unknown][] = [];
  if (block.type === "text") {
    const { style, doc } = liftTextRunStyle({
      doc: properties.text as TextDocLike,
      blockTextColor: typeof properties.textColor === "string" ? properties.textColor : undefined,
    });
    if (!getIsTextRunStyleEmpty(style)) {
      textRunStyleByBlockId.set(block.id, {
        ...style,
        ...(style.isColorFollowingBlock === true ? { followedColor: properties.textColor as string } : {}),
      });
    }
    if (style.fontSize !== undefined) lifted.push(["fontSize", fontSizeNumber(style.fontSize)]);
    if (style.fontFamily !== undefined) lifted.push(["fontFamily", style.fontFamily]);
    if (style.isBold === true) lifted.push(["bold", true]);
    inner = serializeTextDoc(replaceLinkHrefs({ doc, assets }) as Parameters<typeof serializeTextDoc>[0]);
    delete properties.text;
  } else {
    const innerProperty = INNER_TEXT_PROPERTY_BY_TYPE[block.type];
    if (innerProperty !== undefined && typeof properties[innerProperty] === "string") {
      inner = escapeText(properties[innerProperty] as string);
      delete properties[innerProperty];
    }
  }
  const omittable = context === undefined ? new Set<string>() : getOmittablePropertyNames({ block, context });
  const attributes: [string, unknown][] = [];
  let isPaddingPlaced = false;
  for (const [name, value] of Object.entries(properties)) {
    if (value === undefined || omittable.has(name)) continue;
    if ((PADDING_NAMES as readonly string[]).includes(name)) {
      if (isPaddingPlaced || context === undefined) {
        if (context === undefined) attributes.push([name, value]);
        continue;
      }
      isPaddingPlaced = true;
      const shownSides = PADDING_NAMES.filter((side) => properties[side] !== undefined && !omittable.has(side));
      const resolved = resolveRenderedStyles({ block, context });
      const shorthand = formatBoxShorthand(PADDING_NAMES.map((side) => Number(resolved[side] ?? properties[side] ?? 0)));
      /*
        One side off its default reads cheaper as that side alone
        (paddingBottom=14 is four tokens, pad="0 0 14" eight).
      */
      if (shownSides.length === 1 && shorthand.includes(" ")) {
        attributes.push([shownSides[0]!, properties[shownSides[0]!]]);
      } else {
        attributes.push([PADDING_SHORTHAND, shorthand]);
      }
      continue;
    }
    attributes.push([name, toHandle({ name, value, assets })]);
  }
  attributes.push(...lifted);
  return { block, attributes: collapseBackground(attributes), inner };
}

/*
  backgroundImageUrl, backgroundSize, backgroundPosition and backgroundRepeat
  become one bgimg="<url> <size> <position> <repeat>"; backgroundOverlay
  becomes overlay="<color> <opacity>".
*/
function collapseBackground(attributes: [string, unknown][]): [string, unknown][] {
  const byName = new Map(attributes);
  const url = byName.get("backgroundImageUrl");
  const collapsed: [string, unknown][] = [];
  const canCollapseImage = typeof url === "string" && !/\s/.test(url);
  for (const [name, value] of attributes) {
    if (canCollapseImage && BACKGROUND_IMAGE_NAMES.includes(name)) {
      if (name !== "backgroundImageUrl") continue;
      const parts = BACKGROUND_IMAGE_NAMES.map((part) => byName.get(part)).filter((part) => part !== undefined);
      collapsed.push([BACKGROUND_IMAGE_SHORTHAND, parts.join(" ")]);
      continue;
    }
    if (name === "backgroundOverlay" && isOverlay(value)) {
      collapsed.push([OVERLAY_SHORTHAND, `${value.color} ${value.opacity}`]);
      continue;
    }
    collapsed.push([name, value]);
  }
  return collapsed;
}

function isOverlay(value: unknown): value is { color: string; opacity: number } {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    Object.keys(record).length === 2 &&
    typeof record.color === "string" &&
    !/\s/.test(record.color) &&
    typeof record.opacity === "number"
  );
}

/*
  Mine shared attribute bundles. Every pairwise intersection of two blocks'
  style attributes (of the same type) is a candidate; the one that saves the
  most characters is declared, the blocks containing it use it, and the
  search repeats over the rest. A greedy pick, deterministic for a document.
*/
const STYLE_REFERENCE_COST = " s=xx".length;

function getAttributeCost(attributes: ReadonlyArray<readonly [string, unknown]>): number {
  return formatAttributeList(attributes).length;
}

const PADDING_STYLE_NAMES: readonly string[] = ["pad", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft"];

function getStyleAttributes(view: BlockView): [string, unknown][] {
  const styleNames = STYLE_ATTRIBUTES_BY_TYPE[view.block.type];
  if (styleNames === undefined) return [];
  return view.attributes.filter(([name]) => styleNames.includes(name) || PADDING_STYLE_NAMES.includes(name));
}

function containsAll({
  attributes,
  subset,
}: {
  attributes: ReadonlyArray<readonly [string, unknown]>;
  subset: ReadonlyArray<readonly [string, unknown]>;
}): boolean {
  return subset.every(([name, value]) => attributes.some(([ownName, ownValue]) => ownName === name && ownValue === value));
}

function buildStyles(views: readonly BlockView[]): Map<string, NamedStyle> {
  const styles = new Map<string, NamedStyle>();
  let remaining = views.filter((view) => getStyleAttributes(view).length >= MIN_STYLE_ATTRIBUTES);
  for (;;) {
    let best: { blockType: string; attributes: [string, unknown][]; users: BlockView[]; saving: number } | null = null;
    const seen = new Set<string>();
    for (const [index, first] of remaining.entries()) {
      const firstAttributes = getStyleAttributes(first);
      for (const second of remaining.slice(index + 1)) {
        if (second.block.type !== first.block.type) continue;
        const secondAttributes = getStyleAttributes(second);
        const shared = firstAttributes.filter(([name, value]) =>
          secondAttributes.some(([otherName, otherValue]) => otherName === name && otherValue === value),
        );
        if (shared.length < MIN_STYLE_ATTRIBUTES) continue;
        const key = `${first.block.type}${formatAttributeList(shared)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const users = remaining.filter(
          (view) => view.block.type === first.block.type && containsAll({ attributes: getStyleAttributes(view), subset: shared }),
        );
        const cost = getAttributeCost(shared);
        const saving = users.length * (cost - STYLE_REFERENCE_COST) - (cost + "@style xx\n".length);
        if (saving > 0 && (best === null || saving > best.saving)) {
          best = { blockType: first.block.type, attributes: shared, users, saving };
        }
      }
    }
    if (best === null) break;
    const firstUser = best.users[0]!;
    const base =
      best.blockType === "text"
        ? (/^<(h[1-3]|p)\b/.exec(firstUser.inner)?.[1] ?? "p")
        : (STYLE_NAME_BY_TYPE[best.blockType] ?? best.blockType);
    let name = base;
    for (let suffix = 2; styles.has(name); suffix += 1) name = `${base}${suffix}`;
    styles.set(name, { name, blockType: best.blockType, attributes: best.attributes });
    const users = new Set(best.users);
    remaining = remaining.filter((view) => !users.has(view));
  }
  return styles;
}

/*
  The style a block's attributes contain in full (the one covering the most
  attributes), and the attributes left over.
*/
function applyBestStyle({
  view,
  styles,
}: {
  view: BlockView;
  styles: ReadonlyMap<string, NamedStyle>;
}): [string, unknown][] {
  let best: NamedStyle | undefined;
  for (const style of styles.values()) {
    if (style.blockType !== view.block.type) continue;
    const isContained = style.attributes.every(([name, value]) =>
      view.attributes.some(([ownName, ownValue]) => ownName === name && ownValue === value),
    );
    if (isContained && (best === undefined || style.attributes.length > best.attributes.length)) best = style;
  }
  if (best === undefined) return view.attributes;
  const covered = new Set(best.attributes.map(([name]) => name));
  /*
    The style's padding stands for all four sides, so a block that shows
    padding in another form keeps it.
  */
  return [["s", best.name], ...view.attributes.filter(([name]) => !covered.has(name))];
}

function buildThemeAttributes(globals: Record<string, unknown>): [string, unknown][] {
  const defaults = DEFAULT_GLOBAL_STYLES as Record<string, unknown>;
  const effective = { ...defaults, ...Object.fromEntries(Object.entries(globals).filter(([, value]) => value !== undefined)) };
  const shown = Object.entries(globals).filter(([name, value]) => value !== undefined && value !== defaults[name]);
  const grouped = new Set<string>();
  const attributes: [string, unknown][] = [];
  for (const [group, members] of THEME_GROUPS) {
    const first = effective[members[0]!];
    const isUniform = members.every((member) => effective[member] === first);
    const isShown = members.some((member) => shown.some(([name]) => name === member));
    if (isUniform && isShown) {
      attributes.push([group, first]);
      for (const member of members) grouped.add(member);
    }
  }
  return [...attributes, ...shown.filter(([name]) => !grouped.has(name))];
}

export interface MarkupLevel2View {
  markup: string;
  context: MarkupLevel2Context;
}

interface BuiltViews {
  context: MarkupLevel2Context;
  viewsById: Map<BlockId, BlockView>;
  /*
    The document the views were built over: the document itself, or (when
    it uses components) the document with every definition's blocks added
    as leading sections, so definitions get aliases, styles and defaults
    like any other block.
  */
  viewDoc: EmailDocument;
  definitions: ReturnType<typeof getDefinitions>;
}

/*
  A document that uses components, seen as one where each definition's
  section leads the email. Only the view reads it.
*/
function buildComponentViewDocument(doc: EmailDocument): EmailDocument {
  const definitions = Object.values(getDefinitions(doc));
  const root = doc[ROOT_BLOCK_ID]!;
  const { globals } = root.properties as { globals?: unknown };
  const viewDoc: EmailDocument = { ...doc };
  for (const definition of definitions) Object.assign(viewDoc, definition.blocks);
  viewDoc[ROOT_BLOCK_ID] = {
    ...root,
    childrenIds: [...definitions.map((definition) => definition.rootId), ...root.childrenIds],
    properties: globals === undefined ? {} : { globals },
  } as Block;
  return viewDoc;
}

/*
  The URLs instances override count toward the asset table too, so a
  handle declared for the base also shortens the instances' photos.
*/
function buildComponentAssetDocument(doc: EmailDocument, viewDoc: EmailDocument): EmailDocument {
  const assetDoc: EmailDocument = { ...viewDoc };
  const definitions = getDefinitions(doc);
  for (const block of Object.values(doc)) {
    const instance = getComponentInstance(block);
    if (instance === undefined) continue;
    for (const [childId, properties] of Object.entries(instance.overrides)) {
      const child = definitions[instance.componentId]?.blocks[childId];
      if (child === undefined) continue;
      assetDoc[`${block.id}/${childId}`] = { ...child, properties } as Block;
    }
  }
  return assetDoc;
}

function buildViews(doc: EmailDocument): BuiltViews {
  const hasComponents = getHasComponents(doc);
  const viewDoc = hasComponents ? buildComponentViewDocument(doc) : doc;
  const renderContexts = buildRenderContexts(viewDoc);
  const assets = buildAssetTable(hasComponents ? buildComponentAssetDocument(doc, viewDoc) : doc);
  const textRunStyleByBlockId = new Map<BlockId, TextRunStyle>();
  const viewsById = new Map<BlockId, BlockView>();
  for (const block of Object.values(viewDoc)) {
    if (block.id === ROOT_BLOCK_ID || getComponentInstance(block) !== undefined) continue;
    viewsById.set(
      block.id,
      buildBlockView({ block, context: renderContexts.get(block.id), assets, textRunStyleByBlockId }),
    );
  }
  const ordered = collectInDocumentOrder(viewDoc).flatMap((id) => {
    const view = viewsById.get(id);
    return view === undefined ? [] : [view];
  });
  const stylesByName = buildStyles(ordered);
  const styleNameByBlockId = new Map<BlockId, string>();
  for (const view of viewsById.values()) {
    view.attributes = applyBestStyle({ view, styles: stylesByName });
    const [firstName, firstValue] = view.attributes[0] ?? [];
    if (firstName === "s" && typeof firstValue === "string") styleNameByBlockId.set(view.block.id, firstValue);
  }
  return {
    context: { aliases: buildIdAliases(viewDoc), assets, stylesByName, textRunStyleByBlockId, styleNameByBlockId },
    viewsById,
    viewDoc,
    definitions: getDefinitions(doc),
  };
}

function collectInDocumentOrder(doc: EmailDocument): BlockId[] {
  const order: BlockId[] = [];
  const walk = (id: BlockId) => {
    const block = doc[id];
    if (block === undefined) return;
    if (id !== ROOT_BLOCK_ID) order.push(id);
    for (const childId of block.childrenIds) walk(childId);
  };
  walk(ROOT_BLOCK_ID);
  return order;
}

/*
  Build only the context (aliases, styles, assets) for a document.
*/
export function buildMarkupLevel2Context(doc: EmailDocument): MarkupLevel2Context {
  return buildViews(doc).context;
}

function serializeBlockView({
  doc,
  blockId,
  depth,
  built,
}: {
  doc: EmailDocument;
  blockId: BlockId;
  depth: number;
  built: BuiltViews;
}): string[] {
  const block = doc[blockId];
  if (getComponentInstance(block) !== undefined) return serializeUseLevel2({ block: block!, built });
  const view = built.viewsById.get(blockId);
  if (block === undefined || view === undefined) return [];
  const padding = "";
  const id = built.context.aliases.aliasById.get(blockId) ?? blockId;
  const singleNodeTag = block.type === "text" ? getSingleNodeTag(view.inner) : null;
  if (singleNodeTag !== null) {
    /*
      A text block holding one bare heading or paragraph is written as that
      node: <h1 id=t5 …>Hi</h1> is <text id=t5 …><h1>Hi</h1></text>.
    */
    const content = view.inner.slice(singleNodeTag.length + 2, -(singleNodeTag.length + 3));
    return [`${padding}<${singleNodeTag} id=${id}${formatAttributeList(view.attributes)}>${content}</${singleNodeTag}>`];
  }
  const gutterSpacerId = getGutterSpacerId({ doc, block });
  if (gutterSpacerId !== null) {
    const spacerId = built.context.aliases.aliasById.get(gutterSpacerId) ?? gutterSpacerId;
    return [`${padding}<${block.type} id=${id}${formatAttributeList(view.attributes)} ${GUTTER_SHORTHAND}=${spacerId} />`];
  }
  const openTag = `${padding}<${block.type} id=${id}${formatAttributeList(view.attributes)}`;
  if (block.childrenIds.length === 0) {
    return [view.inner === "" ? `${openTag} />` : `${openTag}>${view.inner}</${block.type}>`];
  }
  return [
    `${openTag}>`,
    ...block.childrenIds.flatMap((childId) => serializeBlockView({ doc, blockId: childId, depth: depth + 1, built })),
    `${padding}</${block.type}>`,
  ];
}

/*
  An instance as <use>: override keys use the children's aliases and URLs
  their handles. Text overrides are written as stored (no lifted styling).
*/
function serializeUseLevel2({ block, built }: { block: Block; built: BuiltViews }): string[] {
  const instance = getComponentInstance(block)!;
  const { aliasById } = built.context.aliases;
  const { attributes, texts } = splitInstanceOverrides({
    definition: built.definitions[instance.componentId],
    overrides: instance.overrides,
  });
  const shown = attributes.map(([name, value]): [string, unknown] => {
    const dot = name.indexOf(".");
    const childId = dot === -1 ? undefined : name.slice(0, dot);
    const property = dot === -1 ? name : name.slice(dot + 1);
    const key = childId === undefined ? property : `${aliasById.get(childId) ?? childId}.${property}`;
    return [key, toHandle({ name: property, value, assets: built.context.assets })];
  });
  const id = aliasById.get(block.id) ?? block.id;
  const openTag = `<${USE_TAG} id=${id} ${COMPONENT_TAG}=${instance.componentId}${formatAttributeList(shown)}`;
  if (texts.length === 0) return [`${openTag} />`];
  return [
    `${openTag}>`,
    ...texts.map(
      ([childId, text]) =>
        `<text ${TEXT_OVERRIDE_REF}=${aliasById.get(childId) ?? childId}>${serializeTextDoc(
          replaceLinkHrefs({ doc: text as TextDocLike, assets: built.context.assets }) as Parameters<typeof serializeTextDoc>[0],
        )}</text>`,
    ),
    `</${USE_TAG}>`,
  ];
}

/*
  Each definition once, in level 2 spelling, before the sections.
*/
function serializeComponentsLevel2(built: BuiltViews): string[] {
  return Object.entries(built.definitions).flatMap(([componentId, definition]) => [
    `<${COMPONENT_TAG} id=${componentId} name=${formatLevel2Value(definition.name)}>`,
    ...serializeBlockView({ doc: built.viewDoc, blockId: definition.rootId, depth: 1, built }),
    `</${COMPONENT_TAG}>`,
  ]);
}

/*
  The tag of a text body that is exactly one heading or paragraph without
  attributes, else null.
*/
function getSingleNodeTag(inner: string): string | null {
  const match = /^<(h[1-3]|p)>([\s\S]*)<\/\1>$/.exec(inner);
  if (match === null) return null;
  const [, tag, content] = match;
  return content!.includes(`</${tag!}>`) || content!.includes(`<${tag!}>`) || /<\/?(?:h[1-3]|p)[\s>]/.test(content!)
    ? null
    : tag!;
}

function formatHeader(context: MarkupLevel2Context): string[] {
  return [
    ...[...context.stylesByName.values()].map((style) => `@style ${style.name}${formatAttributeList(style.attributes)}`),
    ...[...context.assets.prefixByHandle].map(([handle, prefix]) => `@asset ${handle} ${prefix}`),
  ];
}

/*
  The whole document as level 2 markup, with the context it was built from.
*/
export function toMarkupLevel2(doc: EmailDocument): MarkupLevel2View {
  const built = buildViews(doc);
  const root = doc[ROOT_BLOCK_ID];
  const globals = root?.type === "root" ? ((root.properties.globals ?? {}) as Record<string, unknown>) : {};
  const lines = [
    ...formatHeader(built.context),
    `<email${formatAttributeList(buildThemeAttributes(globals))}>`,
    ...(getHasComponents(doc) ? serializeComponentsLevel2(built) : []),
    ...(root?.childrenIds ?? []).flatMap((sectionId) =>
      serializeBlockView({ doc: built.viewDoc, blockId: sectionId, depth: 1, built }),
    ),
    "</email>",
  ];
  return { markup: lines.join("\n"), context: built.context };
}

/*
  One block and its subtree as level 2 markup (the getBlock tool). Styles
  and handles it uses are the ones declared in the document view.
*/
export function blockToMarkupLevel2(doc: EmailDocument, blockId: BlockId): string {
  if (blockId === ROOT_BLOCK_ID) return toMarkupLevel2(doc).markup;
  const built = buildViews(doc);
  return serializeBlockView({ doc: built.viewDoc, blockId, depth: 0, built }).join("\n");
}

/*
  The @style and @asset lines alone, for a document shown as an outline.
*/
export function formatMarkupLevel2Header(context: MarkupLevel2Context): string {
  return formatHeader(context).join("\n");
}
