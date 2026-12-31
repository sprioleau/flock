import { parse as parseHtml5 } from "parse5";
import type { EmailDocument } from "@flock/email-sdk";
import { MAX_NESTED_ROW_DEPTH, TEXT_LETTER_SPACING_RANGE, TEXT_LINE_HEIGHT_RANGE, checkDocumentIntegrity, emailDocumentSchema } from "@flock/email-sdk";

/* eslint-disable max-params */

interface ParsedTextNode {
  type: "text";
  data: string;
}

interface ParsedElement {
  type: "tag" | "script" | "style";
  name: string;
  attribs: Record<string, string>;
  children: ParsedNode[];
}

interface ParsedOtherNode {
  type: "comment" | "directive" | "cdata";
}

type ParsedNode = ParsedTextNode | ParsedElement | ParsedOtherNode;
type ChildNode = ParsedNode;
type Element = ParsedElement;

/*
  Parses HTML the way browsers do (the HTML5 algorithm): misnested and
  malformed markup, common in sent email, lands where an inbox shows it.
  The result keeps the small node shape the importer reads, with parents.
*/
interface Html5Node {
  nodeName: string;
  tagName?: string;
  attrs?: { name: string; value: string }[];
  childNodes?: Html5Node[];
  content?: { childNodes?: Html5Node[] };
  value?: string;
  data?: string;
}

function parseAsBrowsersDo(html: string): { children: ParsedNode[] } {
  function convert(node: Html5Node, parent: ParsedNode | null): ParsedNode | null {
    if (node.nodeName === "#text") return Object.assign({ type: "text" as const, data: node.value ?? "" }, { parent });
    if (node.nodeName === "#comment") return Object.assign({ type: "comment" as const, data: node.data ?? "" }, { parent });
    if (node.tagName === undefined) return null;
    const name = node.tagName.toLowerCase();
    const element = Object.assign(
      {
        type: (name === "script" ? "script" : name === "style" ? "style" : "tag") as ParsedElement["type"],
        name,
        attribs: Object.fromEntries((node.attrs ?? []).map((attribute) => [attribute.name, attribute.value])),
        children: [] as ParsedNode[],
      },
      { parent },
    );
    for (const child of node.childNodes ?? node.content?.childNodes ?? []) {
      const converted = convert(child, element);
      if (converted !== null) element.children.push(converted);
    }
    return element;
  }
  const root = parseHtml5(html) as unknown as Html5Node;
  const children: ParsedNode[] = [];
  for (const child of root.childNodes ?? []) {
    const converted = convert(child, null);
    if (converted !== null) children.push(converted);
  }
  return { children };
}

/*
  Preview-only HTML email importer. The returned document is the only value
  that may enter the editor; sanitizedHtml is retained for side-by-side
  comparison and provenance, never rendered as editor content.
*/

export const MAX_HTML_IMPORT_BYTES = 512 * 1024;

const SAFE_SOURCE_TAGS = new Set([
  "a",
  "b",
  "body",
  "br",
  "div",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "head",
  "hr",
  "html",
  "img",
  "i",
  "li",
  "ol",
  "p",
  "span",
  "strong",
  "s",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "u",
  "ul",
]);

const ACTIVE_TAGS = new Set([
  "audio",
  "embed",
  "form",
  "iframe",
  "object",
  "script",
  "style",
  "svg",
  "video",
]);

const UNSUPPORTED_LAYOUT_TAGS = new Set(["center", "font", "marquee", "noscript", "picture", "source"]);

const SAFE_STYLE_PROPERTIES = new Set([
  "background-color",
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "margin",
  "margin-bottom",
  "margin-left",
  "margin-right",
  "margin-top",
  "padding",
  "padding-bottom",
  "padding-left",
  "padding-right",
  "padding-top",
  "text-align",
  "text-transform",
]);

const SAFE_TEXT_STYLE_PROPERTIES = new Set(["color", "font-family", "font-size"]);

/*
  Box properties a table, cell or div draws itself with. Read into the
  computed styles so a stylesheet rule counts as much as an inline style;
  none of them inherit.
*/
const BOX_CSS_PROPERTIES = new Set([
  "border",
  "border-bottom",
  "border-top",
  "border-color",
  "border-radius",
  "border-spacing",
  "border-style",
  "border-width",
  "box-shadow",
  "height",
  "max-width",
  "vertical-align",
  "width",
]);

const SAFE_CSS_PROPERTIES = new Set([
  ...SAFE_STYLE_PROPERTIES,
  ...BOX_CSS_PROPERTIES,
  "background",
  "background-image",
  "background-position",
  "background-repeat",
  "background-size",
  "border-collapse",
]);

const INHERITED_CSS_PROPERTIES = new Set([
  "border-collapse",
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "text-align",
  "text-transform",
]);

/*
  Bounds on the work a stylesheet can cause. Email frameworks ship several
  hundred selectors, and the brand's own rules come after them, so a low cap
  silently dropped exactly the rules that style the email.
*/
const MAX_STYLESHEET_RULES = 2048;
const OWN_TEXT_ALIGN = "--own-text-align";
const OWN_FONT_WEIGHT = "--own-font-weight";
/*
  An element's own display, kept under a name no CSS property can have:
  read only to break text where an inline element is shown as a block.
*/
const OWN_DISPLAY = "--own-display";
const BLOCK_DISPLAYS = new Set(["block", "flex", "grid", "table", "list-item"]);
const NORMAL_LINE_HEIGHT = 1.2;
const MAX_STYLESHEET_DECLARATIONS = 8192;
const UNREPRESENTED_CSS_PROPERTIES = new Set([
  "margin",
  "margin-bottom",
  "margin-left",
  "margin-right",
  "margin-top",
]);

type BlockType = "section" | "row" | "column" | "text" | "button" | "image" | "divider" | "link" | "spacer";

export type HtmlImportWarningCode =
  | "active-content-removed"
  | "unsupported-feature"
  | "background-image-removed"
  | "unsafe-url-removed"
  | "relative-url-removed"
  | "tracking-pixel-removed"
  | "hidden-content-removed"
  | "web-font-unavailable"
  | "source-too-large";

export interface HtmlImportWarning {
  code: HtmlImportWarningCode;
  detail: string;
}

export interface HtmlImportReport {
  importerVersion: "1";
  warnings: HtmlImportWarning[];
  unsupportedFeatures: string[];
  blockCount: number;
}

export interface HtmlEmailImportResult {
  document: EmailDocument;
  report: HtmlImportReport;
  sanitizedHtml: string;
}

export class HtmlEmailImportError extends Error {
  readonly code: "empty" | "too-large" | "invalid-document";

  constructor(code: "empty" | "too-large" | "invalid-document", message: string) {
    super(message);
    this.name = "HtmlEmailImportError";
    this.code = code;
  }
}

interface MutableReport {
  warnings: HtmlImportWarning[];
  unsupportedFeatures: Set<string>;
}

interface StyleMap {
  [property: string]: string;
}

interface StyleRule {
  selector: string;
  tokens: string[];
  declarations: StyleMap;
  specificity: number;
  order: number;
}

interface IdFactory {
  next(type: BlockType): string;
}

interface ConversionContext {
  document: EmailDocument;
  ids: IdFactory;
  report: MutableReport;
  baseUrl: string | null;
  computedStyles: WeakMap<Element, StyleMap>;
  /*
    Width of the email's content area, measured once from the outermost
    fixed-width container (600 when the source declares none).
  */
  contentWidth: number;
  /*
    The table cell or element each column was made from.
  */
  columnSources: Map<string, Element>;
  /*
    Elements whose fill and image a section already draws.
  */
  sectionDrawn: WeakSet<Element>;
}

function createIdFactory(): IdFactory {
  const counts = new Map<BlockType, number>();
  return {
    next(type) {
      const nextCount = (counts.get(type) ?? 0) + 1;
      counts.set(type, nextCount);
      const suffix = nextCount.toString(36).padStart(4, "0").slice(-4);
      return `${type === "section" ? "sec" : type === "row" ? "row" : type === "column" ? "col" : type === "text" ? "txt" : type === "button" ? "btn" : type === "image" ? "img" : type === "divider" ? "div" : type === "spacer" ? "spc" : "lnk"}_${suffix}`;
    },
  };
}

function warn(report: MutableReport, code: HtmlImportWarningCode, detail: string): void {
  if (report.warnings.some((warning) => warning.code === code && warning.detail === detail)) {
    return;
  }
  report.warnings.push({ code, detail });
}

function elementName(node: ChildNode): string | null {
  return node.type === "tag" || node.type === "script" || node.type === "style" ? node.name.toLowerCase() : null;
}

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function escapeAttribute(text: string): string {
  return escapeHtml(text).replaceAll("'", "&#39;");
}

function sanitizeStyle(rawStyle: string, allowedProperties: Set<string>): string {
  const declarations: string[] = [];
  for (const declaration of rawStyle.split(";")) {
    const separator = declaration.indexOf(":");
    if (separator < 1) continue;
    const property = declaration.slice(0, separator).trim().toLowerCase();
    const value = declaration.slice(separator + 1).trim();
    if (!allowedProperties.has(property) || value.length === 0) continue;
    if (/[{}<>]|url\s*\(|expression\s*\(|@import/i.test(value)) continue;
    if (property === "text-align" && !/^(left|center|right)$/i.test(value)) continue;
    if (property === "font-size" && !/^\d+(?:\.\d+)?px$/i.test(value)) continue;
    if (property.startsWith("padding-") && !/^\d+(?:\.\d+)?px$/i.test(value)) continue;
    declarations.push(`${property}:${value}`);
  }
  return declarations.join(";");
}

function styleDeclarations(rawStyle: string): StyleMap {
  const declarations: StyleMap = {};
  for (const declaration of rawStyle.split(";")) {
    const separator = declaration.indexOf(":");
    if (separator < 1) continue;
    const property = declaration.slice(0, separator).trim().toLowerCase();
    const value = declaration.slice(separator + 1).trim();
    if (property.length > 0 && value.length > 0) declarations[property] = value;
  }
  return declarations;
}

function cssTextContent(nodes: ChildNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === "text") return node.data;
      if (node.type === "tag" || node.type === "style") return cssTextContent(node.children);
      return "";
    })
    .join("");
}

function safeFontFamily(value: string): string | undefined {
  const normalized = value.trim();
  if (
    normalized.length === 0 ||
    normalized.length > 200 ||
    /[{}<>;:]|url\s*\(|expression\s*\(|@import/i.test(normalized) ||
    !/^[a-z\d\s,'"._-]+$/i.test(normalized)
  ) {
    return undefined;
  }
  return normalized;
}

function safeCssLength(value: string): string | undefined {
  const normalized = value.trim().toLowerCase();
  /*
    A bare zero is a valid length; rejecting it threw away whole padding
    shorthands such as "0 30px 35px".
  */
  if (/^0+(?:\.0+)?$/.test(normalized)) return "0px";
  if (!/^\d+(?:\.\d+)?px$/.test(normalized)) return undefined;
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1600 ? normalized : undefined;
}

function safeCssValue(property: string, value: string): string | undefined {
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > 512 || /[{}<>]|expression\s*\(|@import/i.test(normalized)) return undefined;
  if (property === "color" || property === "background-color") return safeColor(normalized);
  if (property === "font-family") return safeFontFamily(normalized);
  if (property === "font-size") {
    return /^\d+px$/i.test(normalized) && safeCssLength(normalized) !== undefined
      ? normalized.toLowerCase()
      : undefined;
  }
  if (property === "font-weight") return /^(normal|bold|bolder|lighter|[1-9]00)$/i.test(normalized) ? normalized.toLowerCase() : undefined;
  if (property === "line-height") return /^(?:\d+(?:\.\d+)?|\d+(?:\.\d+)?(?:px|%|em))$/i.test(normalized) ? normalized.toLowerCase() : undefined;
  if (property === "text-transform") return /^(none|uppercase|lowercase|capitalize)$/i.test(normalized) ? normalized.toLowerCase() : undefined;
  if (property === "text-align") return /^(left|center|right)$/i.test(normalized) ? normalized.toLowerCase() : undefined;
  if (property === "border-collapse") return /^(collapse|separate)$/i.test(normalized.replace(/\s*!important\s*$/i, "")) ? normalized.replace(/\s*!important\s*$/i, "").toLowerCase() : undefined;
  if (property.startsWith("padding") || property.startsWith("margin")) {
    if (property === "padding" || property === "margin") {
      const values = normalized.split(/\s+/);
      return values.length >= 1 && values.length <= 4 && values.every((item) => safeCssLength(item) !== undefined)
        ? values.join(" ")
        : undefined;
    }
    return safeCssLength(normalized);
  }
  if (property === "background-size") return safeBackgroundSize(normalized);
  if (property === "background-position") return safeBackgroundPosition(normalized);
  if (property === "background-repeat") return safeBackgroundRepeat(normalized);
  if (BOX_CSS_PROPERTIES.has(property)) {
    const value = normalized.replace(/!important\s*$/i, "").trim().toLowerCase();
    return /^[#a-z\d(),.%\s-]+$/.test(value) && !/url\s*\(/.test(value) ? value : undefined;
  }
  if (property === "background" || property === "background-image") {
    if (/gradient\s*\(|,|url\s*\([^)]*url\s*\(/i.test(normalized)) return undefined;
    return normalized;
  }
  return undefined;
}

function sanitizedCssDeclarations(rawStyle: string, report: MutableReport): StyleMap {
  const declarations: StyleMap = {};
  for (const [property, value] of Object.entries(styleDeclarations(rawStyle))) {
    if (property === "display") {
      const display = value.replace(/!important\s*$/i, "").trim().toLowerCase();
      if (BLOCK_DISPLAYS.has(display)) {
        declarations[OWN_DISPLAY] = display;
        continue;
      }
    }
    if (!SAFE_CSS_PROPERTIES.has(property)) {
      report.unsupportedFeatures.add("stylesheet");
      warn(report, "unsupported-feature", `The stylesheet property ${property} was omitted.`);
      continue;
    }
    const safeValue = safeCssValue(property, value);
    if (safeValue === undefined) {
      report.unsupportedFeatures.add("stylesheet");
      warn(report, "unsupported-feature", `An unsafe or unsupported value for ${property} was omitted.`);
      continue;
    }
    if (UNREPRESENTED_CSS_PROPERTIES.has(property)) {
      report.unsupportedFeatures.add("stylesheet");
      warn(report, "unsupported-feature", `The stylesheet property ${property} was omitted because the editor cannot represent it.`);
      continue;
    }
    declarations[property] = safeValue;
  }
  return declarations;
}

function safeInlineDeclarations(rawStyle: string, report: MutableReport): StyleMap {
  const declarations: StyleMap = {};
  for (const [property, value] of Object.entries(styleDeclarations(rawStyle))) {
    if (property === "display") {
      const display = value.replace(/!important\s*$/i, "").trim().toLowerCase();
      if (BLOCK_DISPLAYS.has(display)) declarations[OWN_DISPLAY] = display;
      continue;
    }
    if (!SAFE_CSS_PROPERTIES.has(property)) continue;
    const safeValue = safeCssValue(property, value);
    if (safeValue === undefined) continue;
    if (UNREPRESENTED_CSS_PROPERTIES.has(property)) {
      report.unsupportedFeatures.add("stylesheet");
      warn(report, "unsupported-feature", `The inline style property ${property} was omitted because the editor cannot represent it.`);
      continue;
    }
    declarations[property] = safeValue;
  }
  return declarations;
}

/*
  ":link" is the one pseudo-class understood: in a freshly opened email every
  link with an href is unvisited, so "a:link" matches it.
*/
const COMPOUND_SELECTOR = /^(?:[a-z][a-z\d_-]*)?(?:#[a-z\d_-]+)?(?:\.[a-z\d_-]+)*(?::link)?$/i;
const MAX_SELECTOR_COMPOUNDS = 6;

/*
  A selector split into compound selectors and the combinators between them,
  read right to left: tokens[0] is the compound that must match the element.
  Only descendant (space) and child (>) combinators are understood; anything
  else (attributes, pseudo-classes, siblings) returns null so the rule is
  reported and left out.
*/
function selectorTokens(selector: string): string[] | null {
  const tokens = selector.trim().replace(/\s*>\s*/g, " > ").split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens[0] === ">" || tokens[tokens.length - 1] === ">") return null;
  let compounds = 0;
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === ">") {
      if (tokens[index + 1] === ">") return null;
      continue;
    }
    if (token.length === 0 || !COMPOUND_SELECTOR.test(token)) return null;
    compounds += 1;
  }
  return compounds <= MAX_SELECTOR_COMPOUNDS ? tokens.reverse() : null;
}

function selectorSpecificity(tokens: string[]): number {
  return tokens
    .filter((token) => token !== ">")
    .reduce((total, compound) => total + (compound.match(/#/g)?.length ?? 0) * 100 + ((compound.match(/\./g)?.length ?? 0) + (compound.endsWith(":link") ? 1 : 0)) * 10 + (/^[a-z]/i.test(compound) ? 1 : 0), 0);
}

function compoundMatches(compound: string, element: Element): boolean {
  if (compound.endsWith(":link") && (element.name.toLowerCase() !== "a" || element.attribs.href === undefined)) return false;
  const tagMatch = /^([a-z][a-z\d_-]*)/i.exec(compound);
  if (tagMatch !== null && tagMatch[1].toLowerCase() !== element.name.toLowerCase()) return false;
  const idMatch = /#([a-z\d_-]+)/i.exec(compound);
  if (idMatch !== null && idMatch[1] !== (element.attribs.id ?? "")) return false;
  const expectedClasses = [...compound.matchAll(/\.([a-z\d_-]+)/gi)].map((match) => match[1]);
  const classes = new Set((element.attribs.class ?? "").split(/\s+/).filter(Boolean));
  return expectedClasses.every((className) => classes.has(className));
}

/*
  Whether the element satisfies tokens[index..], walking up the tree. A
  descendant combinator tries every ancestor in turn, so ".a .b p" still
  matches when the nearest .b has no .a above it but a farther one does.
*/
function tokensMatchFrom(tokens: string[], index: number, element: Element): boolean {
  if (!compoundMatches(tokens[index], element)) return false;
  if (index === tokens.length - 1) return true;
  if (tokens[index + 1] === ">") {
    const parent = parentElement(element);
    return parent !== null && tokensMatchFrom(tokens, index + 2, parent);
  }
  for (let ancestor = parentElement(element); ancestor !== null; ancestor = parentElement(ancestor)) {
    if (tokensMatchFrom(tokens, index + 1, ancestor)) return true;
  }
  return false;
}

/*
  The bucket a rule is filed under: the most selective part of the compound
  that must match the element itself, so each element only tests rules that
  could apply to it.
*/
function ruleIndexKey(tokens: string[]): string {
  const compound = tokens[0];
  const id = /#([a-z\d_-]+)/i.exec(compound)?.[1];
  if (id !== undefined) return `#${id}`;
  const className = /\.([a-z\d_-]+)/i.exec(compound)?.[1];
  if (className !== undefined) return `.${className}`;
  return /^([a-z][a-z\d_-]*)/i.exec(compound)?.[1]?.toLowerCase() ?? "*";
}

function candidateRules(index: Map<string, StyleRule[]>, element: Element): StyleRule[] {
  const keys = [element.name.toLowerCase(), "*"];
  if (element.attribs.id) keys.push(`#${element.attribs.id}`);
  for (const className of new Set((element.attribs.class ?? "").split(/\s+/).filter(Boolean))) keys.push(`.${className}`);
  return keys.flatMap((key) => index.get(key) ?? []);
}

function parseStylesheetRules(nodes: ChildNode[], report: MutableReport): StyleRule[] {
  const rules: StyleRule[] = [];
  let order = 0;

  function balancedCssBlocks(css: string): Array<{ header: string; body: string }> {
    const blocks: Array<{ header: string; body: string }> = [];
    let cursor = 0;
    while (cursor < css.length) {
      const openBrace = css.indexOf("{", cursor);
      if (openBrace === -1) break;
      let depth = 1;
      let quote: string | null = null;
      let index = openBrace + 1;
      for (; index < css.length && depth > 0; index += 1) {
        const character = css[index];
        if (quote !== null) {
          if (character === quote && css[index - 1] !== "\\") quote = null;
          continue;
        }
        if (character === "\"" || character === "'") {
          quote = character;
        } else if (character === "{") {
          depth += 1;
        } else if (character === "}") {
          depth -= 1;
        }
      }
      if (depth !== 0) break;
      blocks.push({ header: css.slice(cursor, openBrace).trim(), body: css.slice(openBrace + 1, index - 1) });
      cursor = index;
    }
    return blocks;
  }

  function visit(children: ChildNode[]): void {
    for (const node of children) {
      if (node.type === "style") {
        const css = cssTextContent(node.children)
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/@(import|charset|namespace)\b[^;{}]*(?:;|$)/gi, () => {
            report.unsupportedFeatures.add("stylesheet");
            warn(report, "unsupported-feature", "At-rules were omitted from the stylesheet.");
            return "";
          });
        for (const block of balancedCssBlocks(css)) {
          if (rules.length >= MAX_STYLESHEET_RULES) {
            report.unsupportedFeatures.add("stylesheet");
            warn(report, "unsupported-feature", "Stylesheet rule limit reached; remaining rules were omitted.");
            break;
          }
          const rawSelector = block.header;
          if (rawSelector.startsWith("@")) {
            report.unsupportedFeatures.add("stylesheet");
            warn(report, "unsupported-feature", "At-rules were omitted from the stylesheet.");
            continue;
          }
          const selectors = rawSelector.split(",").map((selector) => selector.trim()).filter(Boolean);
          const declarations = sanitizedCssDeclarations(block.body, report);
          if (Object.keys(declarations).length === 0) continue;
          if (order + Object.keys(declarations).length > MAX_STYLESHEET_DECLARATIONS) {
            report.unsupportedFeatures.add("stylesheet");
            warn(report, "unsupported-feature", "Stylesheet declaration limit reached; remaining declarations were omitted.");
            continue;
          }
          order += Object.keys(declarations).length;
          for (const selector of selectors) {
            const tokens = selectorTokens(selector);
            if (tokens === null) {
              report.unsupportedFeatures.add("stylesheet");
              warn(report, "unsupported-feature", `The stylesheet selector ${selector} was omitted.`);
              continue;
            }
            rules.push({ selector, tokens, declarations, specificity: selectorSpecificity(tokens), order });
          }
        }
      }
      if (node.type === "tag" || node.type === "script" || node.type === "style") visit(node.children);
    }
  }
  visit(nodes);
  return rules;
}

function expandSpacing(declarations: StyleMap, property: "padding" | "margin"): StyleMap {
  const expanded: StyleMap = {};
  const shorthand = declarations[property];
  if (shorthand !== undefined) {
    const values = shorthand.split(/\s+/);
    const [top, right, bottom, left] = values.length === 1
      ? [values[0], values[0], values[0], values[0]]
      : values.length === 2
        ? [values[0], values[1], values[0], values[1]]
        : values.length === 3
          ? [values[0], values[1], values[2], values[1]]
          : [values[0], values[1], values[2], values[3]];
    expanded[`${property}-top`] = top;
    expanded[`${property}-right`] = right;
    expanded[`${property}-bottom`] = bottom;
    expanded[`${property}-left`] = left;
  }
  for (const side of ["top", "right", "bottom", "left"]) {
    const key = `${property}-${side}`;
    if (declarations[key] !== undefined) expanded[key] = declarations[key];
  }
  return expanded;
}

function safeColor(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  /*
    Builders mark colors !important to win over webmail styles; the
    color itself is what the email shows.
  */
  const normalized = value.replace(/\s*!important\s*$/i, "").trim();
  if (
    normalized.length === 0 ||
    normalized.length > 100 ||
    /[{}<>"']|url\s*\(|expression\s*\(|@import|;|:/i.test(normalized)
  ) {
    return undefined;
  }
  return /^[#a-z\d(),.%\s+-]+$/i.test(normalized) ? normalized : undefined;
}

function buildComputedStyles(nodes: ChildNode[], rules: StyleRule[], report: MutableReport): WeakMap<Element, StyleMap> {
  const computedStyles = new WeakMap<Element, StyleMap>();
  const ruleIndex = new Map<string, StyleRule[]>();
  for (const rule of rules) {
    const key = ruleIndexKey(rule.tokens);
    const bucket = ruleIndex.get(key);
    if (bucket === undefined) ruleIndex.set(key, [rule]);
    else bucket.push(rule);
  }
  function visit(children: ChildNode[], inherited: StyleMap): void {
    for (const node of children) {
      if (node.type !== "tag") continue;
      const matchedRules = candidateRules(ruleIndex, node)
        .filter((rule) => tokensMatchFrom(rule.tokens, 0, node))
        .sort((left, right) => left.specificity - right.specificity || left.order - right.order);
      const declarations: StyleMap = { ...inherited };
      for (const rule of matchedRules) Object.assign(declarations, rule.declarations);
      const inlineDeclarations = safeInlineDeclarations(node.attribs.style ?? "", report);
      Object.assign(declarations, inlineDeclarations);
      const computed: StyleMap = { ...declarations, ...expandSpacing(declarations, "padding") };
      /*
        Whether this element sets text-align itself (a rule that matches it
        or its inline style), as opposed to inheriting it. Kept under a name
        no CSS property can have, read by readInheritedAlign.
      */
      const ownTextAlign = inlineDeclarations["text-align"] ?? [...matchedRules].reverse().find((rule) => rule.declarations["text-align"] !== undefined)?.declarations["text-align"];
      if (ownTextAlign !== undefined) computed[OWN_TEXT_ALIGN] = ownTextAlign;
      /*
        The same for font-weight: a heading only drops its default bold when
        a rule or style sets a weight on the heading itself.
      */
      const ownFontWeight = inlineDeclarations["font-weight"] ?? [...matchedRules].reverse().find((rule) => rule.declarations["font-weight"] !== undefined)?.declarations["font-weight"];
      if (ownFontWeight !== undefined) computed[OWN_FONT_WEIGHT] = ownFontWeight;
      /*
        A link draws in the browser's link color unless a rule or style sets
        a color on the link itself; it never takes its paragraph's color.
      */
      if (node.name.toLowerCase() === "a" && inlineDeclarations.color === undefined && !matchedRules.some((rule) => rule.declarations.color !== undefined)) {
        delete computed.color;
      }
      /*
        A percentage line height computes to a length on the element that
        declares it, and children inherit that length (not the percentage).
        An inherited value is already in px, so only an own declaration can
        still end in %.
      */
      const lineHeight = computed["line-height"];
      if (lineHeight?.endsWith("%") || lineHeight?.endsWith("em")) {
        /*
          An em line height computes to a length the same way.
        */
        const fontSize = Number.parseFloat(computed["font-size"] ?? "16px");
        const factor = Number.parseFloat(lineHeight) / (lineHeight.endsWith("%") ? 100 : 1);
        computed["line-height"] = `${Math.round(fontSize * factor * 100) / 100}px`;
      }
      /*
        A table in the collapsing border model has no padding (CSS 2.1
        17.6.2), so browsers ignore it. Email resets set collapse on every
        table, which made stylesheet padding on wrapper tables add space the
        source never shows.
      */
      if (node.name.toLowerCase() === "table" && computed["border-collapse"] === "collapse") {
        for (const property of ["padding", "padding-top", "padding-right", "padding-bottom", "padding-left"]) delete computed[property];
      }
      computedStyles.set(node, computed);
      const nextInherited: StyleMap = {};
      for (const property of INHERITED_CSS_PROPERTIES) {
        if (computed[property] !== undefined) nextInherited[property] = computed[property];
      }
      visit(node.children, nextInherited);
    }
  }
  visit(nodes, {});
  return computedStyles;
}

function backgroundWarning(context: ConversionContext, detail: string): void {
  warn(context.report, "background-image-removed", detail);
}

function extractCssUrl(rawValue: string, isExact: boolean): string | null {
  const value = rawValue.trim();
  const match = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)]*))\s*\)/i.exec(value);
  if (match === null) return null;
  if (isExact && match[0].trim() !== value) return null;
  if ((value.match(/url\s*\(/gi) ?? []).length !== 1) return null;
  if (/[,]|gradient\s*\(/i.test(value)) return null;
  return match[1] ?? match[2] ?? match[3] ?? null;
}

function safeBackgroundUrl(rawValue: string | undefined, context: ConversionContext, isCssValue = false): string | null {
  if (rawValue === undefined) return null;
  const value = rawValue.trim();
  if (value.length === 0 || /[{}]|\*\||\|\*/.test(value)) {
    backgroundWarning(context, "A merge-tag background image was omitted.");
    return null;
  }
  const urlValue = isCssValue ? extractCssUrl(value, false) : value;
  if (urlValue === null || /[,]|gradient\s*\(|url\s*\(/i.test(isCssValue ? value.replace(/url\([^)]*\)/i, "") : value)) {
    context.report.unsupportedFeatures.add("background-image");
    backgroundWarning(context, "A gradient or multilayer background image was omitted.");
    warn(context.report, "unsupported-feature", "A gradient or multilayer background image was omitted.");
    return null;
  }
  if (urlValue.length > 2048 || /[\u0000-\u001f\u007f"'\\]/.test(urlValue)) {
    backgroundWarning(context, "An oversized or malformed background image URL was omitted.");
    warn(context.report, "unsafe-url-removed", "A malformed URL was omitted.");
    return null;
  }
  const resolved = safeUrl(urlValue, context);
  if (resolved === null) backgroundWarning(context, "An unsafe background image was omitted.");
  return resolved;
}

function safeBackgroundSize(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim().toLowerCase();
  return /^(cover|contain|auto)$/.test(normalized) ? normalized : undefined;
}

/*
  The size a background shorthand gives after its position, as in
  "url(hero.jpg) center center / cover".
*/
function shorthandBackgroundSize(background: string | undefined): string | undefined {
  if (background === undefined) return undefined;
  return /\/\s*(cover|contain|auto)\b/i.exec(background.replace(/url\s*\([^)]*\)/gi, " "))?.[1]?.toLowerCase();
}

function safeBackgroundPosition(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim().toLowerCase();
  const aliases: Record<string, string> = {
    "center top": "top center",
    "left top": "top left",
    "right top": "top right",
    "left center": "center left",
    "right center": "center right",
    "left bottom": "bottom left",
    "center bottom": "bottom center",
    "right bottom": "bottom right",
  };
  const canonical = aliases[normalized] ?? normalized;
  return /^(center|top|right|bottom|left|top left|top center|top right|center left|center center|center right|bottom left|bottom center|bottom right)$/.test(canonical)
    ? canonical
    : undefined;
}

function safeBackgroundRepeat(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim().toLowerCase();
  return /^(repeat|repeat-x|repeat-y|no-repeat)$/.test(normalized) ? normalized : undefined;
}

function readBackgroundProperties(element: Element, context: ConversionContext): Record<string, unknown> {
  const declarations = readComputedStyles(element, context, SAFE_CSS_PROPERTIES);
  const rawImage = declarations["background-image"] ?? declarations.background ?? element.attribs.background;
  const backgroundImageUrl = safeBackgroundUrl(rawImage, context, declarations["background-image"] !== undefined || declarations.background !== undefined);
  const backgroundSize = safeBackgroundSize(declarations["background-size"] ?? shorthandBackgroundSize(declarations.background));
  const backgroundPosition = safeBackgroundPosition(declarations["background-position"]);
  const backgroundRepeat = safeBackgroundRepeat(declarations["background-repeat"]);
  if (declarations["background-size"] !== undefined && backgroundSize === undefined) {
    backgroundWarning(context, "An unsupported background size was omitted.");
  }
  if (declarations["background-position"] !== undefined && backgroundPosition === undefined) {
    backgroundWarning(context, "An unsupported background position was omitted.");
  }
  if (declarations["background-repeat"] !== undefined && backgroundRepeat === undefined) {
    backgroundWarning(context, "An unsupported background repeat value was omitted.");
  }
  if (backgroundImageUrl === null) return {};
  return {
    backgroundImageUrl,
    ...(backgroundSize === undefined ? {} : { backgroundSize }),
    ...(backgroundPosition === undefined ? {} : { backgroundPosition }),
    ...(backgroundRepeat === undefined ? {} : { backgroundRepeat }),
  };
}

function readBackgroundColor(element: Element, context?: ConversionContext): string | undefined {
  const styles = context === undefined ? styleDeclarations(element.attribs.style ?? "") : readComputedStyles(element, context, SAFE_CSS_PROPERTIES);
  /*
    HTML reads a bgcolor of bare hex digits as that hex color.
  */
  const attribute = element.attribs.bgcolor?.trim();
  const legacyColor = attribute !== undefined && /^(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(attribute) ? `#${attribute}` : attribute;
  return safeColor(styles["background-color"] ?? legacyColor ?? plainBackgroundColor(styles.background));
}

function readComputedStyles(element: Element, context: ConversionContext, allowedProperties = SAFE_STYLE_PROPERTIES): StyleMap {
  const styles = context.computedStyles.get(element) ?? {};
  return Object.fromEntries(Object.entries(styles).filter(([property]) => allowedProperties.has(property)));
}

function readBlockSpacing(element: Element, context: ConversionContext): Record<string, number> {
  const styles = readComputedStyles(element, context, SAFE_CSS_PROPERTIES);
  const spacing = expandSpacing(styles, "padding");
  const entries = Object.entries(spacing).flatMap(([property, rawValue]) => {
    const value = Number.parseFloat(rawValue);
    if (!Number.isFinite(value) || value < 0 || value > 1600) return [];
    return [[
      `padding${property.slice("padding-".length, "padding-".length + 1).toUpperCase()}${property.slice("padding-".length + 1)}`,
      value,
    ] as const];
  });
  return Object.fromEntries(entries);
}

function readPaddingValues(element: Element, context: ConversionContext): Record<string, number> {
  const styles = readComputedStyles(element, context, SAFE_CSS_PROPERTIES);
  const spacing = expandSpacing(styles, "padding");
  return Object.fromEntries(
    Object.entries(spacing).flatMap(([property, rawValue]) => {
      const value = Number.parseFloat(rawValue);
      return Number.isFinite(value) && value >= 0 && value <= 1600
        ? [[property.slice("padding-".length), value]]
        : [];
    }),
  );
}

/*
  Alignment the cells around an element give it. Builders center copy and
  buttons with the align attribute or text-align on a cell or wrapper
  rather than on the element; the nearest one that says so wins. A table's
  align attribute places the table, not its text, so it is skipped unless
  the caller places something that moves with the table (an image).
*/
function readInheritedAlign(element: Element, context: ConversionContext, isTablePlacementIncluded = false): "left" | "center" | "right" | undefined {
  let node: Element | null = element;
  for (let depth = 0; node !== null && depth < 8; depth++) {
    const parent: { type?: string } | null | undefined = (node as Element & { parent?: { type?: string } | null }).parent;
    const parentElement: Element | null = parent?.type === "tag" ? (parent as Element) : null;
    /*
      Computed styles carry inherited values; only a text-align set on this
      node itself (it differs from the parent's) or its align attribute
      speaks for it.
    */
    const own = context.computedStyles.get(node);
    const computed = readComputedStyles(node, context, SAFE_CSS_PROPERTIES)["text-align"];
    const inherited = parentElement === null ? undefined : readComputedStyles(parentElement, context, SAFE_CSS_PROPERTIES)["text-align"];
    /*
      A cell's own text-align beats any align attribute above it, even when
      it matches what it would inherit (td { text-align: left } under a
      centered wrapper). Elements made during the import have no computed
      styles and fall back to comparing with the parent.
    */
    const declared = own !== undefined ? own[OWN_TEXT_ALIGN] : computed !== inherited ? computed : undefined;
    const attribute = node.name.toLowerCase() === "table" && !isTablePlacementIncluded ? undefined : node.name.toLowerCase() === "center" ? "center" : node.attribs.align;
    const value = (declared ?? attribute ?? "").toLowerCase();
    if (value === "left" || value === "center" || value === "right") return value;
    node = parentElement;
  }
  return undefined;
}

/*
  A builder button drawn as a block (the link or its border wrapper set to
  display:block or width:100%) fills its column.
*/
function isFullWidthButton(element: Element): boolean {
  const parent = (element as Element & { parent?: { type?: string } | null }).parent;
  const candidates = [element, parent?.type === "tag" && (parent as Element).name.toLowerCase() === "span" ? (parent as Element) : null];
  return candidates.some((candidate) => {
    const style = (candidate?.attribs.style ?? "").toLowerCase();
    return /(?:^|;)\s*display\s*:\s*block\b/.test(style) || /(?:^|;)\s*width\s*:\s*100%/.test(style);
  });
}

function readButtonAlign(element: Element, context: ConversionContext): { align?: "left" | "center" | "right" } {
  /*
    A builder button is often its own shrink-wrapped table whose fill cell
    centers the label. That centers the label inside the button, not the
    button in the email, so placement is read from outside that table.
  */
  let start: Element = element;
  let node: Element | null = element;
  for (let depth = 0; node !== null && depth < 6; depth++) {
    const parent: { type?: string } | null | undefined = (node as Element & { parent?: { type?: string } | null }).parent;
    node = parent?.type === "tag" ? (parent as Element) : null;
    if (node === null) break;
    if (node.name.toLowerCase() === "table") {
      const width = (node.attribs.width ?? /(?:^|;)\s*width\s*:\s*([^;]+)/i.exec(node.attribs.style ?? "")?.[1] ?? "").trim();
      const isShrinkWrapped = width === "" && textContent(node.children).trim() === textContent(element.children).trim();
      if (isShrinkWrapped) {
        const outer: { type?: string } | null | undefined = (node as Element & { parent?: { type?: string } | null }).parent;
        if (outer?.type === "tag") start = outer as Element;
      }
      break;
    }
  }
  const align = readInheritedAlign(start, context);
  return align === undefined ? {} : { align };
}

/*
  The "bulletproof" button draws its box with a fixed width and a line
  height instead of padding. The editor's button is sized by padding, so
  the padding that gives the same box is estimated from the label: about
  0.55em per character across and 1.2em of line inside the line height.
  Without it the 24px default made narrow buttons (a row of 1-10 ratings)
  far wider than the source.
*/
/*
  The color the label is drawn in: the one set on the innermost element
  inside the link that holds the whole label, such as a span inside a
  cell, which beats the link's own color.
*/
function buttonLabelColor(link: Element, context: ConversionContext): string | undefined {
  const label = textContent(link.children).trim();
  let color: string | undefined;
  for (let node = link; ;) {
    const covering = node.children.find((child): child is Element => child.type === "tag" && textContent(child.children).trim() === label);
    if (covering === undefined) break;
    const own = styleDeclarations(covering.attribs.style ?? "").color ?? covering.attribs.color;
    if (own !== undefined) color = readComputedStyles(covering, context, SAFE_CSS_PROPERTIES).color ?? color;
    node = covering;
  }
  return color;
}

function boxSizedButtonPadding(link: Element, context: ConversionContext): Record<string, number> {
  const label = textContent(link.children).trim();
  /*
    The wrappers that hug the link, the link and every element inside it
    that holds the whole label, from the outside in. A line height only draws the button where one of them
    sets it; one inherited from the body would shrink it to a thin bar.
  */
  const chain: Element[] = [...buttonWrappers(link, context).reverse(), link];
  for (let node = link; ;) {
    const covering = node.children.find((child): child is Element => child.type === "tag" && textContent(child.children).trim() === label);
    if (covering === undefined) break;
    chain.push(covering);
    node = covering;
  }
  function isOwnLineHeight(node: Element): boolean {
    const value = context.computedStyles.get(node)?.["line-height"];
    const parent = parentElement(node);
    return value !== undefined && (parent === null || context.computedStyles.get(parent)?.["line-height"] !== value);
  }
  const sized = [...chain].reverse().find((node) => isOwnLineHeight(node) && context.computedStyles.get(node)?.["line-height"]?.endsWith("px"));
  const styles = context.computedStyles.get(link) ?? {};
  const width = pixelValue(styles.width);
  const lineHeight = sized === undefined ? undefined : pixelValue(context.computedStyles.get(sized)?.["line-height"]);
  if (width === undefined && lineHeight === undefined) return {};
  const fontSize = pixelValue((sized === undefined ? styles : context.computedStyles.get(sized) ?? styles)["font-size"]) ?? 14;
  return {
    ...(width === undefined ? {} : { horizontalPadding: Math.max(0, Math.round((width - label.length * fontSize * 0.55) / 2)) }),
    ...(lineHeight === undefined ? {} : { verticalPadding: Math.max(0, Math.round((lineHeight - fontSize * 1.2) / 2)) }),
  };
}

function readButtonPadding(element: Element, context: ConversionContext): Record<string, number> {
  const values = readPaddingValues(element, context);
  const top = values.top;
  const right = values.right;
  const bottom = values.bottom;
  const left = values.left;
  if (top === undefined || right === undefined || bottom === undefined || left === undefined) return {};
  if (top !== bottom || right !== left) {
    warn(context.report, "unsupported-feature", "Asymmetric anchor padding was reduced to the button's vertical and horizontal padding.");
  }
  return { verticalPadding: top, horizontalPadding: left };
}

/*
  The color in a background shorthand that is only a color, such as
  "#9fe870"; anything with an image, gradient or position gives undefined.
*/
/*
  The color in a background shorthand. A browser draws it under the
  shorthand's image, so it is what shows when that image is missing or
  cannot be imported: "#0a3470 url(hero.jpg) center / cover" is a navy band.
*/
function plainBackgroundColor(background: string | undefined): string | undefined {
  if (background === undefined) return undefined;
  const value = background.replace(/!important\s*$/i, "").trim().toLowerCase();
  if (/^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|[a-z]+)$/.test(value)) return value !== "none" && value !== "transparent" ? value : undefined;
  if (/gradient\s*\(/.test(value)) return undefined;
  const withoutUrl = value.replace(/url\s*\([^)]*\)/g, " ");
  return /(?:^|\s)(#[0-9a-f]{3}(?:[0-9a-f]{3})?(?:[0-9a-f]{2})?|rgba?\([^)]*\))(?=\s|$)/.exec(withoutUrl)?.[1];
}

function safeUrl(rawUrl: string | undefined, context: ConversionContext): string | null {
  if (rawUrl === undefined) return null;
  const value = rawUrl.trim();
  if (/^\*\|[^|]+\|\*$/.test(value) || /^mailto:/i.test(value)) return value;
  if (/^[a-z][a-z\d+.-]*:/i.test(value) && !/^https?:\/\//i.test(value)) {
    warn(context.report, "unsafe-url-removed", "A non-web URL was omitted.");
    return null;
  }
  if (context.baseUrl === null && !/^https?:\/\//i.test(value)) {
    warn(context.report, "relative-url-removed", "A relative URL was omitted because no source URL was supplied.");
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(value, context.baseUrl ?? undefined);
  } catch {
    warn(context.report, "unsafe-url-removed", "A malformed URL was omitted.");
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    warn(context.report, "unsafe-url-removed", `A ${parsed.protocol} URL was omitted.`);
    return null;
  }
  return parsed.toString();
}

function safeDimension(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+(?:\.\d+)?(?:px)?$/i.test(value.trim())) return undefined;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 1600 ? parsed : undefined;
}

/*
  CSS text-transform, baked into the words so the editor shows what the
  email showed.
*/
function transformedText(value: string, node: ChildNode, context: ConversionContext): string {
  let element = (node as ChildNode & { parent?: ChildNode | null }).parent ?? null;
  while (element !== null && element.type !== "tag") element = (element as ChildNode & { parent?: ChildNode | null }).parent ?? null;
  const transform = element === null ? undefined : (context.computedStyles.get(element as Element) ?? {})["text-transform"]?.trim().toLowerCase();
  if (transform === "uppercase") return value.toUpperCase();
  if (transform === "lowercase") return value.toLowerCase();
  if (transform === "capitalize") return value.replace(/(^|\s)(\p{L})/gu, (_, space: string, letter: string) => space + letter.toUpperCase());
  return value;
}

function textContent(nodes: ChildNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === "text") return node.data;
      if (node.type === "tag" && node.name.toLowerCase() === "br") return "\n";
      return node.type === "tag" ? textContent(node.children) : "";
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

function addTextMark(marks: Array<Record<string, unknown>>, mark: Record<string, unknown>): Array<Record<string, unknown>> {
  return marks.some((existing) => JSON.stringify(existing) === JSON.stringify(mark)) ? marks : [...marks, mark];
}

function addTextStyleMark(marks: Array<Record<string, unknown>>, attrs: Record<string, string>): Array<Record<string, unknown>> {
  if (Object.keys(attrs).length === 0) return marks;
  const existingIndex = marks.findIndex((mark) => mark.type === "textStyle");
  if (existingIndex === -1) return [...marks, { type: "textStyle", attrs }];
  const nextMarks = [...marks];
  nextMarks[existingIndex] = {
    type: "textStyle",
    attrs: { ...(nextMarks[existingIndex].attrs as Record<string, string> | undefined), ...attrs },
  };
  return nextMarks;
}

/*
  The color a standalone link's words are drawn in: that of the element
  holding its first words, which is the link itself unless the words sit in
  a styled span inside it.
*/
function linkLabelColor(link: Element, context: ConversionContext): string | undefined {
  function holder(element: Element): Element | null {
    for (const child of element.children) {
      if (child.type === "text" && (child as unknown as { data: string }).data.trim() !== "") return element;
      if (child.type === "tag") {
        const found = holder(child as Element);
        if (found !== null) return found;
      }
    }
    return null;
  }
  const own = readComputedStyles(link, context, SAFE_CSS_PROPERTIES).color;
  const inner = readComputedStyles(holder(link) ?? link, context, SAFE_CSS_PROPERTIES).color;
  return inner === undefined || /^(inherit|currentcolor|unset|initial)$/i.test(inner.trim()) ? own : inner;
}

/*
  The marks with any text color taken off, so a link shows the link color.
*/
function withoutTextColor(marks: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return marks.flatMap((mark) => {
    if (mark.type !== "textStyle") return [mark];
    const rest = Object.fromEntries(Object.entries((mark.attrs ?? {}) as Record<string, string>).filter(([key]) => key !== "color"));
    return Object.keys(rest).length === 0 ? [] : [{ type: "textStyle", attrs: rest }];
  });
}

function typographyMarks(styles: StyleMap): Record<string, string> {
  return {
    ...(styles.color === undefined ? {} : { color: styles.color }),
    ...(styles["font-family"] === undefined ? {} : { fontFamily: styles["font-family"] }),
    ...(styles["font-size"] === undefined ? {} : { fontSize: styles["font-size"] }),
  };
}

function inlineNodes(nodes: ChildNode[], context: ConversionContext, inheritedMarks: Array<Record<string, unknown>> = []): Array<Record<string, unknown>> {
  const output: Array<Record<string, unknown>> = [];
  /*
    Text after an inline element shown as a block starts a new line.
  */
  let isBreakPending = false;
  function breakIfPending(): void {
    if (isBreakPending && output.length > 0 && output.at(-1)?.type !== "hardBreak") output.push({ type: "hardBreak" });
    isBreakPending = false;
  }
  for (const node of nodes) {
    if (node.type === "text") {
      const value = transformedText(node.data.replace(/\s+/g, " "), node, context);
      if (value.trim().length > 0) {
        breakIfPending();
        output.push({ type: "text", text: value, ...(inheritedMarks.length > 0 ? { marks: inheritedMarks } : {}) });
      }
      continue;
    }
    const name = elementName(node);
    if (node.type !== "tag" || name === null) continue;
    if (name === "br") {
      output.push({ type: "hardBreak" });
      continue;
    }
    if (ACTIVE_TAGS.has(name)) {
      warn(context.report, "active-content-removed", `<${name}> was removed from the import.`);
      continue;
    }
    let marks = name === "a" && context.computedStyles.get(node)?.color === undefined ? withoutTextColor(inheritedMarks) : inheritedMarks;
    if (name === "strong" || name === "b") marks = addTextMark(marks, { type: "bold" });
    if (name === "em" || name === "i") marks = addTextMark(marks, { type: "italic" });
    if (name === "u" || isUnderlined(node)) marks = addTextMark(marks, { type: "underline" });
    if (name === "s" || name === "strike" || name === "del" || isLineThrough(node)) marks = addTextMark(marks, { type: "strike" });
    marks = addTextStyleMark(marks, typographyMarks(context.computedStyles.get(node) ?? {}));
    if (/^(?:bold|bolder|[6-9]00)$/i.test(context.computedStyles.get(node)?.["font-weight"] ?? "")) {
      marks = addTextMark(marks, { type: "bold" });
    }
    if (name === "a") {
      const href = safeUrl(node.attribs.href, context);
      if (href !== null) marks = addTextMark(marks, { type: "link", attrs: { href } });
    }
    if (name === "span") {
      marks = addTextStyleMark(marks, typographyMarks(readComputedStyles(node, context, SAFE_TEXT_STYLE_PROPERTIES)));
    }
    const children = inlineNodes(node.children, context, marks);
    const isBlock = BLOCK_DISPLAYS.has(context.computedStyles.get(node)?.[OWN_DISPLAY] ?? "");
    if (children.length === 0) continue;
    if (isBlock) isBreakPending = true;
    breakIfPending();
    const { before, after } = inlineSideGaps(node, context);
    if (before.length > 0) output.push({ type: "text", text: before });
    output.push(...children);
    if (after.length > 0) output.push({ type: "text", text: after });
    if (isBlock) isBreakPending = true;
  }
  return output;
}

/*
  Text cannot carry padding, so the gap an inline element's side padding
  and margin open (a menu of padded links) becomes en spaces of about the
  same width outside the element.
*/
function inlineSideGaps(element: Element, context: ConversionContext): { before: string; after: string } {
  const declarations = styleDeclarations(element.attribs.style ?? "");
  const fontSize = Number.parseFloat(context.computedStyles.get(element)?.["font-size"] ?? "") || 16;
  function sidePx(side: "left" | "right"): number {
    let total = 0;
    for (const property of ["padding", "margin"]) {
      const own = declarations[`${property}-${side}`];
      const shorthand = (declarations[property] ?? "").trim().split(/\s+/);
      const fromShorthand = shorthand.length === 1 ? shorthand[0] : shorthand.length <= 3 ? shorthand[1] : side === "right" ? shorthand[1] : shorthand[3];
      const value = Number.parseFloat(own ?? fromShorthand ?? "");
      if (Number.isFinite(value) && value > 0 && /px$|^\d/.test((own ?? fromShorthand ?? "").trim())) total += value;
    }
    return total;
  }
  function spaces(px: number): string {
    return "\u2002".repeat(Math.min(8, Math.round(px / (fontSize * 0.5))));
  }
  return { before: spaces(sidePx("left")), after: spaces(sidePx("right")) };
}

/*
  Struck-through text drawn with CSS (a was-price beside a sale price).
*/
function isLineThrough(element: Element): boolean {
  return /(?:^|;)\s*text-decoration(?:-line)?\s*:[^;]*line-through/i.test(element.attribs.style ?? "");
}

/*
  Underlined inline text, including the hairline some builders draw under a
  link with a bottom border instead of text-decoration.
*/
function isUnderlined(element: Element): boolean {
  const style = element.attribs.style ?? "";
  return (
    /(?:^|;)\s*text-decoration(?:-line)?\s*:[^;]*underline/i.test(style) ||
    /(?:^|;)\s*border-bottom\s*:\s*[1-3](?:\.\d+)?px\s+(?:solid|dotted|dashed)/i.test(style)
  );
}

function textBlockFromElement(element: Element, context: ConversionContext, level?: 1 | 2 | 3): string | null {
  let inheritedMarks: Array<Record<string, unknown>> = [];
  inheritedMarks = addTextStyleMark(inheritedMarks, typographyMarks(readComputedStyles(element, context, SAFE_TEXT_STYLE_PROPERTIES)));
  if (/^(?:bold|bolder|[6-9]00)$/i.test(readComputedStyles(element, context, SAFE_CSS_PROPERTIES)["font-weight"] ?? "")) {
    inheritedMarks = addTextMark(inheritedMarks, { type: "bold" });
  }
  if (isLineThrough(element)) inheritedMarks = addTextMark(inheritedMarks, { type: "strike" });
  const content = inlineNodes(element.children, context, inheritedMarks);
  if (content.length === 0) return blankLine(element, context);
  const styles = readComputedStyles(element, context, SAFE_CSS_PROPERTIES);
  /*
    Headings always draw bold. One the source sets in a regular weight
    (and at a size of its own, so the copy keeps it) becomes copy at that
    size instead, which is how the source looks.
  */
  const isRegularHeading = level !== undefined && /^(?:normal|lighter|[1-5]00)$/i.test(context.computedStyles.get(element)?.[OWN_FONT_WEIGHT] ?? "") && /px$/.test(context.computedStyles.get(element)?.["font-size"] ?? "");
  const paragraph = level === undefined || isRegularHeading
    ? { type: "paragraph", content }
    : { type: "heading", attrs: { level }, content };
  const blockId = context.ids.next("text");
  context.document[blockId] = {
    id: blockId,
    type: "text",
    parentId: "pending",
    childrenIds: [],
    properties: {
      text: { type: "doc", content: [paragraph] },
      ...(() => {
        const align = readInheritedAlign(element, context);
        return align === undefined ? {} : { textAlign: align };
      })(),
      ...(styles.color !== undefined ? { textColor: styles.color } : {}),
      ...(readBackgroundColor(element, context) === undefined ? {} : { backgroundColor: readBackgroundColor(element, context) }),
      ...readTextRhythm(element, context),
      ...naturalMarginBottom(element),
      ...readBlockSpacing(element, context),
    },
  } as never;
  return blockId;
}

/*
  A paragraph holding only a non-breaking space is how builders leave one
  line of space between paragraphs; it becomes a spacer that tall.
*/
function blankLine(element: Element, context: ConversionContext): string | null {
  function rawText(nodes: ChildNode[]): string {
    return nodes.map((node) => (node.type === "text" ? node.data : node.type === "tag" ? rawText(node.children) : "")).join("");
  }
  const raw = rawText(element.children);
  if (borderRule(element.attribs.style ?? "") !== null) return spacerFromCell(element, "pending", context);
  if (!["p", "div"].includes(element.name.toLowerCase()) || !raw.includes("\u00a0") || raw.replace(/[\s\u00a0]/g, "") !== "") return null;
  const styles = context.computedStyles.get(element) ?? {};
  const fontSize = Number.parseFloat(styles["font-size"] ?? "");
  const size = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 14;
  const lineHeight = styles["line-height"];
  const ratio = lineHeight === undefined ? 1.2 : lineHeight.endsWith("px") ? Number.parseFloat(lineHeight) / size : Number.parseFloat(lineHeight);
  const height = Math.round(size * (Number.isFinite(ratio) && ratio > 0 ? ratio : 1.2));
  if (height < 4 || height > 80) return null;
  const spacerId = context.ids.next("spacer");
  context.document[spacerId] = { id: spacerId, type: "spacer", parentId: "pending", childrenIds: [], properties: { height } } as never;
  return spacerId;
}

/*
  The line height and letter spacing a block of copy was set in. They are
  read from the element and from any wrapper inside it that holds all of
  its text (a span around a whole line), the innermost one winning, since
  that is where builders usually put them.
*/
function readTextRhythm(element: Element, context: ConversionContext): { lineHeight?: number; letterSpacing?: number } {
  const text = textContent(element.children).trim();
  const chain: Element[] = [element];
  for (let node = element; ;) {
    const covering = node.children.find((child): child is Element => child.type === "tag" && textContent(child.children).trim() === text);
    if (covering === undefined) break;
    chain.push(covering);
    node = covering;
  }
  function innermost(read: (node: Element) => string | undefined): string | undefined {
    for (let index = chain.length - 1; index >= 0; index -= 1) {
      const value = read(chain[index]);
      if (value !== undefined) return value;
    }
    return undefined;
  }
  const computed = (property: string) => (node: Element) => context.computedStyles.get(node)?.[property];
  const fontSize = Number.parseFloat(innermost(computed("font-size")) ?? "");
  const size = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 14;
  const rhythm: { lineHeight?: number; letterSpacing?: number } = {};
  const lineHeight = innermost(computed("line-height"));
  if (lineHeight !== undefined) {
    const ratio = lineHeight.endsWith("px") ? Number.parseFloat(lineHeight) / size : Number.parseFloat(lineHeight);
    if (Number.isFinite(ratio) && ratio >= TEXT_LINE_HEIGHT_RANGE.min) rhythm.lineHeight = Math.min(TEXT_LINE_HEIGHT_RANGE.max, Math.round(ratio * 100) / 100);
  } else {
    /*
      With no line height anywhere above it, the source's browser sets the
      copy at "normal": about 1.15 of the font size in Arial, 1.2 in
      Helvetica and 1.26 in Source Sans, so 1.2 sits in the middle of the
      usual email fonts. Left unset, the editor's text takes its own fixed 24px lines,
      which made every unstyled block taller than the source.
    */
    rhythm.lineHeight = NORMAL_LINE_HEIGHT;
  }
  let spacing: string | undefined = innermost((node) => styleDeclarations(node.attribs.style ?? "")["letter-spacing"]);
  for (let node = parentElement(element); spacing === undefined && node !== null; node = parentElement(node)) {
    spacing = styleDeclarations(node.attribs.style ?? "")["letter-spacing"];
  }
  const spacingMatch = /^(-?\d+(?:\.\d+)?)(px|em)$/.exec((spacing ?? "").trim().toLowerCase());
  if (spacingMatch !== null) {
    const pixels = spacingMatch[2] === "em" ? Number(spacingMatch[1]) * size : Number(spacingMatch[1]);
    const clamped = Math.max(TEXT_LETTER_SPACING_RANGE.min, Math.min(TEXT_LETTER_SPACING_RANGE.max, Math.round(pixels * 10) / 10));
    if (clamped !== 0) rhythm.letterSpacing = clamped;
  }
  return rhythm;
}

/*
  The space a browser leaves under a paragraph or heading whose style does
  not set a margin. Builders mostly zero it; when they do not, the gap is
  part of the design.
*/
function naturalMarginBottom(element: Element): { paddingBottom?: number } {
  const style = (element.attribs.style ?? "").toLowerCase();
  const explicit = /(?:^|;)\s*margin-bottom\s*:\s*(\d+(?:\.\d+)?)px/.exec(style)?.[1]
    ?? /(?:^|;)\s*margin\s*:\s*(\d+(?:\.\d+)?)(?:px)?\s*(?:;|$)/.exec(style)?.[1]
    ?? /(?:^|;)\s*margin\s*:\s*\S+\s+\S+\s+(\d+(?:\.\d+)?)px/.exec(style)?.[1]
    ?? /(?:^|;)\s*margin\s*:\s*(\d+(?:\.\d+)?)px\s+\S+\s*(?:;|$)/.exec(style)?.[1];
  if (explicit !== undefined) return { paddingBottom: Number(explicit) };
  if (/(?:^|;)\s*margin/.test(style)) return {};
  const natural: Record<string, number> = { p: 16, h1: 21, h2: 20, h3: 19, h4: 21, h5: 22, h6: 25 };
  const value = natural[element.name.toLowerCase()];
  return value === undefined ? { paddingBottom: 0 } : { paddingBottom: value };
}

/*
  An imported email states its own spacing in paddings. Where it states
  none, the block has none: Flock's default gutters and block gaps would
  otherwise be added on top and stretch the email.
*/
function pinUnsetSpacing(context: ConversionContext): void {
  const spaced = new Set(["section", "column", "text", "button", "image", "link"]);
  for (const block of Object.values(context.document) as Array<{ type: string; properties: Record<string, unknown> }>) {
    if (!spaced.has(block.type)) continue;
    const isSection = block.type === "section";
    const sides = isSection || block.type === "column" ? ["paddingTop", "paddingBottom", "paddingLeft", "paddingRight"] : ["paddingBottom"];
    for (const side of sides) {
      if (block.properties[side] === undefined) block.properties[side] = 0;
    }
  }
}

/*
  A spacer cell: a fixed height and nothing in it but a non-breaking space,
  the email-safe way to put a gap between modules. As text it would keep
  only a line of type and lose the gap.
*/
/*
  Characters that draw nothing: spaces of every width, zero-width joiners
  and soft hyphens. A cell of nothing else (even inside spans) shows only
  its height.
*/
const INVISIBLE_TEXT = /[\s\u00a0\u00ad\u034f\u200b-\u200f\u2060\ufeff]/gu;

function isEmptyCell(cell: Element): boolean {
  return cell.children.every((child) => {
    if (child.type === "text") return child.data.replace(INVISIBLE_TEXT, "").length === 0;
    if (child.type === "comment") return true;
    if (child.type !== "tag") return false;
    const name = child.name.toLowerCase();
    if (name === "br") return true;
    return (name === "span" || name === "font" || name === "p" || name === "div") && isEmptyCell(child);
  });
}

function spacerFromCell(cell: Element, parentId: string, context: ConversionContext): string | null {
  if (!isEmptyCell(cell)) return null;
  const style = (cell.attribs.style ?? "").toLowerCase();
  /*
    An empty cell drawn with one solid border edge is a hairline rule.
  */
  const rule = borderRule(style) ?? soleChildRule(cell);
  if (rule !== null) {
    const dividerId = context.ids.next("divider");
    context.document[dividerId] = {
      id: dividerId,
      type: "divider",
      parentId,
      childrenIds: [],
      properties: {
        color: rule.color,
        thickness: rule.thickness,
        /*
          A rule drawn on the edge of a tall empty cell sits that far from
          what is above or below it; the cell's height is that gap.
        */
        ...ruleGap(cell, style, rule.thickness, rule.isBottomEdge),
      },
    } as never;
    return dividerId;
  }
  const height = Number.parseFloat(cell.attribs.height ?? /(?:^|;)\s*height\s*:\s*(\d+(?:\.\d+)?)px/.exec(style)?.[1] ?? /(?:^|;)\s*line-height\s*:\s*(\d+(?:\.\d+)?)px/.exec(style)?.[1] ?? "");
  if (!Number.isFinite(height) || height <= 0 || height > 400) return null;
  const spacerId = context.ids.next("spacer");
  context.document[spacerId] = { id: spacerId, type: "spacer", parentId, childrenIds: [], properties: { height: Math.round(height) } } as never;
  return spacerId;
}

/*
  A solid top or bottom border, written in any order ("1px solid #eee" or
  "solid 1px #eee"), thin enough to read as a hairline rule.
*/
function borderRule(style: string): { thickness: number; color: string; isBottomEdge: boolean } | null {
  const match = /(?:^|;)\s*border-(top|bottom)\s*:\s*([^;]+)/.exec(style.toLowerCase());
  if (match === null) return null;
  const parts: string[] = match[2].trim().match(/rgba?\([^)]*\)|\S+/g) ?? [];
  if (!parts.includes("solid")) return null;
  const width = parts.find((part) => /^\d+(?:\.\d+)?px$/.test(part));
  const color = parts.find((part) => part !== "solid" && part !== width && /^(?:#[0-9a-f]{3,8}|rgba?\([^)]*\)|[a-z]+)$/.test(part));
  const thickness = Math.round(Number.parseFloat(width ?? ""));
  if (color === undefined || !Number.isFinite(thickness) || thickness <= 0 || thickness > 8) return null;
  return { thickness, color, isBottomEdge: match[1] === "bottom" };
}

/*
  MJML and similar builders draw a divider as an empty paragraph with a top
  border inside an otherwise empty cell.
*/
function soleChildRule(cell: Element): ReturnType<typeof borderRule> {
  const children = cell.children.filter((child): child is Element => child.type === "tag");
  return children.length === 1 && ["p", "div"].includes(children[0].name.toLowerCase()) ? borderRule(children[0].attribs.style ?? "") ?? soleChildRule(children[0]) : null;
}

function ruleGap(cell: Element, style: string, thickness: number, isBottomEdge: boolean): { paddingTop: number; paddingBottom: number } {
  const height = Number.parseFloat(cell.attribs.height ?? /(?:^|;)\s*height\s*:\s*(\d+(?:\.\d+)?)px/.exec(style)?.[1] ?? "");
  const gap = Number.isFinite(height) && height > thickness && height <= 400 ? Math.round(height - thickness) : 0;
  return isBottomEdge ? { paddingTop: gap, paddingBottom: 0 } : { paddingTop: 0, paddingBottom: gap };
}

function hasStructuralDescendant(element: Element): boolean {
  return element.children.some((child) => {
    if (child.type !== "tag") return false;
    const name = child.name.toLowerCase();
    return name === "table" || name === "img" || name === "hr" || hasStructuralDescendant(child);
  });
}

/*
  Block-level children (paragraphs, headings, lists, divs) each start a
  block of their own; read as one text they would run together.
*/
function hasBlockChildren(element: Element): boolean {
  return element.children.some((child) => child.type === "tag" && /^(?:blockquote|div|h[1-6]|li|ol|p|table|ul)$/i.test(child.name));
}

function shouldConvertCellAsRichText(element: Element): boolean {
  const hasDirectText = element.children.some(
    (child) => child.type === "text" && child.data.trim().length > 0,
  );
  if (!hasDirectText) {
    return false;
  }
  return !element.children.some(
    (child) =>
      child.type === "tag" &&
      /^(?:div|h[1-6]|hr|img|ol|p|table|ul)$/i.test(child.name),
  );
}

function imageDescendants(element: Element): Element[] {
  return element.children.flatMap((child) => {
    if (child.type !== "tag") return [];
    return child.name.toLowerCase() === "img" ? [child] : imageDescendants(child);
  });
}

function appendChild(parentId: string, childId: string, context: ConversionContext): void {
  const parent = context.document[parentId] as { childrenIds: string[] } | undefined;
  if (parent === undefined) return;
  parent.childrenIds.push(childId);
  const child = context.document[childId] as { parentId: string; type: string } | undefined;
  if (child !== undefined) child.parentId = parentId;
}

/*
  An image shows no wider than the column it lands in, whatever width its
  markup names (builders often name the whole email's width).
*/
function widthWithin(width: number | undefined, available: number | undefined): number | undefined {
  return width === undefined || available === undefined || available <= 0 ? width : Math.min(width, Math.round(available));
}

function addLeaf(element: Element, parentId: string, context: ConversionContext, available?: number): string | null {
  const name = element.name.toLowerCase();
  if (name === "img") {
    const width = widthWithin(imageWidth(element), available);
    const height = safeDimension(element.attribs.height);
    if ((width !== undefined && width <= 2) || (height !== undefined && height <= 2)) {
      warn(context.report, "tracking-pixel-removed", "A one- or two-pixel image was treated as a tracking pixel and removed.");
      return null;
    }
    const src = safeUrl(element.attribs.src, context);
    if (src === null) return null;
    const imageId = context.ids.next("image");
    context.document[imageId] = {
      id: imageId,
      type: "image",
      parentId,
      childrenIds: [],
      properties: {
        src,
        alt: element.attribs.alt ?? "",
        ...(width === undefined ? {} : { width }),
        ...imageNaturalSize(element),
        ...imageAlign(element, element, context),
        ...imageCorners(element, width, context),
      },
    } as never;
    return imageId;
  }
  if (name === "hr") {
    const dividerId = context.ids.next("divider");
    /*
      A rule styled with a border keeps that line's color and thickness.
    */
    const rule = edgeRule(element, "top", context) ?? edgeRule(element, "bottom", context);
    context.document[dividerId] = {
      id: dividerId,
      type: "divider",
      parentId,
      childrenIds: [],
      properties: rule === null ? {} : { color: rule.color, thickness: rule.thickness },
    } as never;
    return dividerId;
  }
  if (name === "a") {
    const linkedImages = imageDescendants(element);
    if (linkedImages.length === 1 && textContent(element.children).length === 0) {
      const linkedImage = linkedImages[0];
      const width = widthWithin(imageWidth(linkedImage), available);
      const height = safeDimension(linkedImage.attribs.height);
      if ((width !== undefined && width <= 2) || (height !== undefined && height <= 2)) {
        warn(context.report, "tracking-pixel-removed", "A one- or two-pixel image was treated as a tracking pixel and removed.");
        return null;
      }
      const src = safeUrl(linkedImage.attribs.src, context);
      if (src === null) return null;
      const href = safeUrl(element.attribs.href, context);
      const imageId = context.ids.next("image");
      context.document[imageId] = {
        id: imageId,
        type: "image",
        parentId,
        childrenIds: [],
        properties: {
          src,
          alt: linkedImage.attribs.alt ?? "",
          ...(width === undefined ? {} : { width }),
          ...(href === null ? {} : { href }),
          ...imageNaturalSize(linkedImage),
          ...imageAlign(linkedImage, element, context),
        },
      } as never;
      return imageId;
    }
    const label = transformedText(textContent(element.children), element.children[0] ?? element, context);
    if (label.length === 0) return null;
    const styles = readComputedStyles(element, context, SAFE_CSS_PROPERTIES);
    const button = readButtonBox(element, context);
    const isButton = button !== null;
    /*
      Templates and archived sends often blank their links to "#" or leave
      a stub such as "http://". The button or link keeps a "#" placeholder
      so the person can set the real link; an unusable URL (malformed,
      relative with no source URL, or not a web link) is dropped and
      reported, never kept.
    */
    const isPlaceholderHref = /^#?$/.test((element.attribs.href ?? "").trim());
    const href = isPlaceholderHref ? "#" : safeUrl(element.attribs.href, context) ?? "#";
    const blockId = context.ids.next(isButton ? "button" : "link");
    context.document[blockId] = isButton
      ? {
          id: blockId,
          type: "button",
          parentId,
          childrenIds: [],
          properties: {
            label,
            href,
            ...button,
            ...(buttonLabelColor(element, context) ?? styles.color) === undefined ? {} : { textColor: buttonLabelColor(element, context) ?? styles.color },
            ...(styles["font-family"] === undefined ? {} : { fontFamily: styles["font-family"] }),
            ...readButtonAlign(element, context),
            ...(isFullWidthButton(element) ? { isFullWidth: true } : {}),
            ...buttonLabelType(element, context),
          },
        }
      : {
          id: blockId,
          type: "link",
          parentId,
          childrenIds: [],
          properties: {
            text: label,
            href,
            ...(() => {
              const textColor = linkLabelColor(element, context);
              return textColor === undefined ? {} : { textColor };
            })(),
            ...(styles["font-family"] === undefined ? {} : { fontFamily: styles["font-family"] }),
            ...(styles["font-size"] === undefined ? {} : { fontSize: Number.parseFloat(styles["font-size"]) }),
            ...(() => {
              const align = readInheritedAlign(element, context);
              return align === undefined ? {} : { align };
            })(),
            ...readBlockSpacing(element, context),
          },
        };
    return blockId;
  }
  const headingMatch = /^h([1-6])$/.exec(name);
  if (headingMatch !== null) {
    return textBlockFromElement(element, context, Math.min(3, Number(headingMatch[1])) as 1 | 2 | 3);
  }
  if (["p", "li", "div", "span", "td", "th"].includes(name)) {
    if (hasStructuralDescendant(element) || (name !== "p" && hasBlockChildren(element))) return null;
    const wrappedButton = soleLink(element);
    if (wrappedButton !== null && readButtonBox(wrappedButton, context) !== null) return addLeaf(wrappedButton, parentId, context);
    return textBlockFromElement(element, context);
  }
  if (UNSUPPORTED_LAYOUT_TAGS.has(name)) {
    context.report.unsupportedFeatures.add(name);
    warn(context.report, "unsupported-feature", `<${name}> was flattened into supported content.`);
    return null;
  }
  return null;
}

/*
  Two CSS colors that are the same: hex in its short or long form, in any
  case, or identical strings.
*/
function isSameColor(left: string, right: string | undefined): boolean {
  if (right === undefined) return false;
  function expand(color: string): string {
    const value = color.trim().toLowerCase();
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(value);
    return short === null ? value : `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  }
  return expand(left) === expand(right);
}

function isTransparent(color: string | undefined): boolean {
  const value = color?.trim().toLowerCase();
  return value === undefined || value === "transparent" || /^rgba\([^)]*,\s*0(?:\.0+)?\s*\)$/.test(value);
}

/*
  ---------------------------------------------------------------------------
  Boxes: what a table, row, cell or div draws around its content
  ---------------------------------------------------------------------------

  Every table, row and cell is mapped the same way: the box it draws (fill,
  gradient, background image, border, corners, shadow, padding, height and
  vertical alignment) becomes the box fields of the block it turns into.
*/

type VerticalAlign = "top" | "middle" | "bottom";
type HorizontalAlign = "left" | "center" | "right";

interface BoxStyle {
  /*
    Fill, gradient, background image, border, corners and shadow, already
    named as the row and column fields they become.
  */
  surface: Record<string, unknown>;
  padding: Record<string, number>;
  minHeight?: number;
  verticalAlign?: VerticalAlign;
  width?: { px: number } | { percent: number };
}

function parentElement(element: Element): Element | null {
  const parent = (element as Element & { parent?: { type?: string } | null }).parent;
  return parent?.type === "tag" ? (parent as Element) : null;
}

function pixelValue(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const match = /^\s*(\d+(?:\.\d+)?)(?:px)?\s*$/i.exec(raw);
  if (match === null) return undefined;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : undefined;
}

/*
  The tokens of a CSS value, keeping rgb(...) and similar together.
*/
function cssTokens(value: string): string[] {
  return value.trim().split(/\s+(?![^(]*\))/).filter(Boolean);
}

function uniformToken(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const tokens = cssTokens(value);
  return tokens.length > 0 && tokens.every((token) => token === tokens[0]) ? tokens[0] : undefined;
}

/*
  A border drawn the same on every side. CSS draws none unless a style is
  given, and a transparent one shows nothing.
*/
function readBorder(styles: StyleMap): Record<string, unknown> {
  let width: number | undefined;
  let lineStyle: string | undefined;
  let color: string | undefined;
  for (const token of cssTokens(styles.border ?? "")) {
    if (pixelValue(token) !== undefined) width = pixelValue(token);
    else if (/^(?:thin|medium|thick)$/.test(token)) width = token === "thin" ? 1 : token === "medium" ? 3 : 5;
    else if (/^(?:none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)$/.test(token)) lineStyle = token;
    else color = token;
  }
  const sideWidth = uniformToken(styles["border-width"]);
  if (sideWidth !== undefined && pixelValue(sideWidth) !== undefined) width = pixelValue(sideWidth);
  lineStyle = uniformToken(styles["border-style"]) ?? lineStyle;
  color = safeColor(uniformToken(styles["border-color"]) ?? color);
  if (width === undefined || width <= 0 || lineStyle === undefined || lineStyle === "none" || lineStyle === "hidden" || isTransparent(color)) {
    return {};
  }
  return {
    borderSize: Math.min(20, Math.max(1, Math.round(width))),
    borderColor: color,
    ...(lineStyle === "dashed" || lineStyle === "dotted" ? { borderStyle: lineStyle } : {}),
  };
}

/*
  A corner radius the same on every corner.
*/
function readRadius(value: string | undefined): number {
  const token = uniformToken((value ?? "").split("/")[0]);
  const radius = pixelValue(token);
  return radius === undefined ? 0 : Math.min(999, Math.round(radius));
}

function readShadow(value: string | undefined): Record<string, unknown> {
  if (value === undefined || value === "none") return {};
  const tokens = cssTokens(value);
  const colorIndex = tokens.findIndex((token) => /^(?:#|rgba?\()/.test(token));
  if (colorIndex === -1 || tokens.includes("inset")) return {};
  const color = tokens[colorIndex]!.replace(/\s+/g, "");
  const lengths = tokens.filter((_, index) => index !== colorIndex).map((token) => /^(-?\d+(?:\.\d+)?)(?:px)?$/.exec(token)?.[1]);
  if (lengths.length < 2 || lengths.some((length) => length === undefined)) return {};
  const [x, y, blur = "0"] = lengths as string[];
  function clamp(raw: string, low: number, high: number) {
    return Math.min(high, Math.max(low, Math.round(Number(raw))));
  }
  const shadow = { x: clamp(x!, -40, 40), y: clamp(y!, -40, 40), blur: clamp(blur, 0, 60), color };
  return /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\([\d.,%\s]+\))$/i.test(color) ? { shadow } : {};
}

/*
  A two-color linear gradient written inline as the background.
*/
function readGradient(element: Element): Record<string, unknown> {
  const declarations = styleDeclarations(element.attribs.style ?? "");
  const value = declarations["background-image"] ?? declarations.background ?? "";
  const match = /linear-gradient\(\s*(?:(-?\d+(?:\.\d+)?)deg\s*,|to\s+(top|bottom|left|right)\s*,)?([^)]*(?:\([^)]*\)[^)]*)*)\)/i.exec(value);
  if (match === null) return {};
  const colors = [...match[3]!.matchAll(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi)].map((color) => color[0].toLowerCase());
  if (colors.length < 2) return {};
  const directions: Record<string, number> = { top: 0, right: 90, bottom: 180, left: 270 };
  const angle = match[1] !== undefined ? ((Number(match[1]) % 360) + 360) % 360 : directions[(match[2] ?? "bottom").toLowerCase()]!;
  return { backgroundGradient: { from: colors[0], to: colors[colors.length - 1], angle } };
}

function readDeclaredWidth(element: Element, styles: StyleMap): BoxStyle["width"] {
  for (const raw of [styles.width, element.attribs.width, styles["max-width"]]) {
    if (raw === undefined) continue;
    const percent = /^\s*(\d+(?:\.\d+)?)%\s*$/.exec(raw)?.[1];
    if (percent !== undefined) return { percent: Number(percent) };
    const pixels = pixelValue(raw);
    if (pixels !== undefined && pixels > 0) return { px: pixels };
  }
  return undefined;
}

function readVerticalAlign(element: Element, styles: StyleMap): VerticalAlign | undefined {
  const value = (styles["vertical-align"] ?? element.attribs.valign ?? "").trim().toLowerCase();
  if (value === "top" || value === "baseline") return "top";
  if (value === "middle" || value === "center") return "middle";
  if (value === "bottom") return "bottom";
  return undefined;
}

/*
  The table a cell or row belongs to.
*/
function tableOf(element: Element): Element | null {
  let node = parentElement(element);
  while (node !== null && node.name.toLowerCase() !== "table") node = parentElement(node);
  return node;
}

function readBoxStyle(element: Element, context: ConversionContext): BoxStyle {
  const styles = readComputedStyles(element, context, SAFE_CSS_PROPERTIES);
  const backgroundColor = readBackgroundColor(element, context) ?? plainBackgroundColor(styles.background);
  const radius = readRadius(styles["border-radius"]);
  const surface: Record<string, unknown> = context.sectionDrawn.has(element) ? {} : {
    ...(isTransparent(backgroundColor) ? {} : { backgroundColor }),
    ...readGradient(element),
    ...readBackgroundProperties(element, context),
    ...readBorder(styles),
    ...(radius > 0 ? { borderRadius: radius } : {}),
    ...readShadow(styles["box-shadow"]),
  };
  const name = element.name.toLowerCase();
  let padding = readBlockSpacing(element, context);
  /*
    A table's cellpadding pads every cell that sets no padding of its own.
  */
  if ((name === "td" || name === "th") && Object.keys(padding).length === 0) {
    const cellPadding = pixelValue(tableOf(element)?.attribs.cellpadding);
    if (cellPadding !== undefined && cellPadding > 0) {
      padding = { paddingTop: cellPadding, paddingRight: cellPadding, paddingBottom: cellPadding, paddingLeft: cellPadding };
    }
  }
  const height = pixelValue(element.attribs.height) ?? pixelValue(styles.height);
  const row = name === "td" || name === "th" ? parentElement(element) : null;
  const verticalAlign = readVerticalAlign(element, styles) ?? (row === null ? undefined : readVerticalAlign(row, {}));
  const width = readDeclaredWidth(element, styles);
  return {
    surface,
    padding,
    ...(height !== undefined && height > 0 && height <= 800 ? { minHeight: Math.round(height) } : {}),
    ...(verticalAlign === undefined ? {} : { verticalAlign }),
    ...(width === undefined ? {} : { width }),
  };
}

/*
  Whether the box shows anything of its own: a fill, gradient, image,
  border or shadow. Corners alone draw nothing.
*/
function hasSurface(surface: Record<string, unknown>): boolean {
  return ["backgroundColor", "backgroundGradient", "backgroundImageUrl", "borderSize", "shadow"].some((key) => surface[key] !== undefined);
}

function hasPadding(box: BoxStyle): boolean {
  return Object.values(box.padding).some((value) => value > 0);
}

function sidePadding(padding: Record<string, number>): number {
  return (padding.paddingLeft ?? 0) + (padding.paddingRight ?? 0);
}

function borderWidth(surface: Record<string, unknown>): number {
  return typeof surface.borderSize === "number" ? surface.borderSize * 2 : 0;
}

/*
  The row or column fields a box becomes. Without a surface of its own
  the corner radius is dropped: it would round nothing.
*/
function boxProperties(box: BoxStyle): Record<string, unknown> {
  const surface = hasSurface(box.surface) ? box.surface : {};
  return {
    ...surface,
    ...Object.fromEntries(Object.entries(box.padding).map(([side, value]) => [side, Math.min(1600, Math.round(value))])),
    ...(box.minHeight === undefined ? {} : { minHeight: box.minHeight }),
  };
}

/*
  ---------------------------------------------------------------------------
  Buttons
  ---------------------------------------------------------------------------
*/

/*
  The elements that hug a link and nothing else: the spans, paragraphs and
  divs around it with the same text, up to and including the cell, when
  that cell sits in a table that shrinks to its content (its box is the
  link's box, as a bulletproof button draws it).
*/
function buttonWrappers(link: Element, context: ConversionContext): Element[] {
  const label = textContent(link.children);
  const wrappers: Element[] = [];
  let node = parentElement(link);
  while (node !== null && ["span", "div", "p", "b", "strong", "font", "td", "th"].includes(node.name.toLowerCase())) {
    if (textContent(node.children) !== label || imageDescendants(node).length > 0) break;
    if (["td", "th"].includes(node.name.toLowerCase())) {
      const table = tableOf(node);
      /*
        A table with no set width shrinks to its label, so its cell hugs
        the link; a max-width alone only caps it.
      */
      const tableStyles = table === null ? {} : readComputedStyles(table, context, SAFE_CSS_PROPERTIES);
      const isAutoWidth = (tableStyles.width ?? "auto").replace(/!important/i, "").trim().toLowerCase() === "auto" && (table?.attribs.width ?? "auto").toLowerCase() === "auto";
      if (table !== null && isAutoWidth) {
        wrappers.push(node);
      }
      break;
    }
    wrappers.push(node);
    node = parentElement(node);
  }
  return wrappers;
}

/*
  A link is a button when its own box or a wrapper that hugs it has a fill
  or a border. The fill, border, corners and padding come from the link
  first, then from its wrappers.
*/
/*
  The label's own size, weight and letter spacing, read from the link and
  any element inside it that holds the whole label.
*/
function buttonLabelType(link: Element, context: ConversionContext): Record<string, unknown> {
  const text = textContent(link.children).trim();
  let node = link;
  for (;;) {
    const covering = node.children.find((child): child is Element => child.type === "tag" && textContent(child.children).trim() === text);
    if (covering === undefined) break;
    node = covering;
  }
  const styles = context.computedStyles.get(node) ?? {};
  const result: Record<string, unknown> = {};
  const size = Number.parseFloat(styles["font-size"] ?? "");
  if (Number.isFinite(size) && /px$/.test(styles["font-size"] ?? "")) result.fontSize = Math.max(10, Math.min(40, Math.round(size)));
  const weight = (styles["font-weight"] ?? "").replace(/!important/i, "").trim().toLowerCase();
  const numeric = weight === "bold" || weight === "bolder" ? 700 : Number.parseInt(weight, 10);
  if (Number.isFinite(numeric) && numeric >= 500) result.fontWeight = Math.min(800, Math.round(numeric / 100) * 100);
  const { letterSpacing } = readTextRhythm(link, context);
  if (letterSpacing !== undefined) result.letterSpacing = letterSpacing;
  return result;
}

/*
  Elements inside a link that hold its whole label, outermost first: a link
  wrapped around a one-cell table puts the button's fill on that cell.
*/
function coveringDescendants(link: Element): Element[] {
  const label = textContent(link.children).trim();
  const found: Element[] = [];
  let node = link;
  for (;;) {
    const tags = node.children.filter((child): child is Element => child.type === "tag");
    const covering = tags.length === 1 && textContent(tags[0].children).trim() === label ? tags[0] : undefined;
    if (covering === undefined) break;
    found.push(covering);
    node = covering;
  }
  return found;
}

function readButtonBox(link: Element, context: ConversionContext): Record<string, unknown> | null {
  const chain = [...coveringDescendants(link).filter((node) => ["td", "th", "a", "span", "div"].includes(node.name.toLowerCase())).reverse(), link, ...buttonWrappers(link, context)];
  const surfaces = chain.map((node) => readBoxStyle(node, context).surface);
  const backgroundColor = surfaces.find((surface) => typeof surface.backgroundColor === "string")?.backgroundColor;
  const border = surfaces.find((surface) => typeof surface.borderSize === "number");
  const gradient = surfaces.find((surface) => surface.backgroundGradient !== undefined)?.backgroundGradient;
  const shadow = surfaces.find((surface) => surface.shadow !== undefined)?.shadow;
  if (backgroundColor === undefined && border === undefined && gradient === undefined) return null;
  const radius = surfaces.find((surface) => typeof surface.borderRadius === "number")?.borderRadius;
  const padding = chain.map((node) => readButtonPadding(node, context)).find((values) => Object.keys(values).length > 0) ?? boxSizedButtonPadding(link, context);
  /*
    A button with a border and no fill of its own is outlined. Left unset,
    its fill would fall back to the theme's button color and draw solid.
  */
  const fill = backgroundColor ?? (border !== undefined && gradient === undefined ? "transparent" : undefined);
  return {
    ...(fill === undefined ? {} : { backgroundColor: fill }),
    ...(border === undefined ? {} : { borderSize: border.borderSize, borderColor: border.borderColor, ...(border.borderStyle === undefined ? {} : { borderStyle: border.borderStyle }) }),
    ...(radius === undefined ? {} : { borderRadius: radius }),
    ...(gradient === undefined ? {} : { backgroundGradient: gradient }),
    ...(shadow === undefined ? {} : { shadow }),
    ...padding,
  };
}

/*
  The one link an element holds when the link is all of its text.
*/
function soleLink(element: Element): Element | null {
  const links: Element[] = [];
  function collect(node: Element): void {
    for (const child of node.children) {
      if (child.type !== "tag") continue;
      if (child.name.toLowerCase() === "a") links.push(child);
      else collect(child);
    }
  }
  collect(element);
  if (links.length !== 1) return null;
  const link = links[0]!;
  const label = textContent(link.children);
  return label.length > 0 && label === textContent(element.children) && imageDescendants(element).length === 0 ? link : null;
}

/*
  A cell whose box is drawn by the button it holds: the box goes on the
  button, not on a column around it.
*/
function isButtonCell(cell: Element, context: ConversionContext): boolean {
  const link = soleLink(cell);
  return link !== null && buttonWrappers(link, context).includes(cell) && readButtonBox(link, context) !== null;
}

function readCellBox(cell: Element, context: ConversionContext): BoxStyle {
  const box = readBoxStyle(cell, context);
  return isButtonCell(cell, context) ? { ...box, surface: {}, padding: {} } : box;
}

/*
  ---------------------------------------------------------------------------
  Images
  ---------------------------------------------------------------------------
*/

/*
  An image's set pixel size, from its attributes or its inline style: the
  proportion the email holds for it before it loads. Unknown when either
  side is missing or relative.
*/
/*
  An image rounded to half its size or more is drawn as a circle, the way
  builders crop profile photos; smaller radii keep their corners.
*/
function imageCorners(image: Element, width: number | undefined, context: ConversionContext): { shape?: "circle"; borderRadius?: number } {
  const value = (readComputedStyles(image, context, SAFE_CSS_PROPERTIES)["border-radius"] ?? "").replace(/!important/i, "").trim();
  if (value === "") return {};
  const percent = /^(\d+(?:\.\d+)?)%$/.exec(uniformToken(value.split("/")[0]) ?? "")?.[1];
  if (percent !== undefined) return Number(percent) >= 50 ? { shape: "circle" } : {};
  const radius = readRadius(value);
  if (radius <= 0) return {};
  return width !== undefined && radius * 2 >= width ? { shape: "circle" } : { borderRadius: radius };
}

function imageNaturalSize(image: Element): { naturalSize?: { width: number; height: number } } {
  const declarations = styleDeclarations(image.attribs.style ?? "");
  const width = safeDimension(image.attribs.width) ?? safeDimension(declarations.width);
  const height = safeDimension(image.attribs.height) ?? safeDimension(declarations.height);
  return width === undefined || height === undefined
    ? {}
    : { naturalSize: { width: Math.round(width), height: Math.round(height) } };
}

/*
  A percentage width is a share of the cell holding the image: when that
  cell has a pixel width, the image shows at that share of it.
*/
function fluidImageWidth(image: Element, percent: number): number | undefined {
  type WithParent = { parent?: ChildNode | null };
  let ancestor = (image as unknown as WithParent).parent ?? null;
  while (ancestor !== null && ancestor.type === "tag") {
    const cell = ancestor as unknown as Element;
    const name = cell.name.toLowerCase();
    if (name === "td" || name === "th") {
      const cellWidth = safeDimension(styleDeclarations(cell.attribs.style ?? "").width) ?? safeDimension(cell.attribs.width);
      return cellWidth === undefined ? undefined : Math.round((cellWidth * percent) / 100);
    }
    ancestor = (ancestor as WithParent).parent ?? null;
  }
  return undefined;
}

/*
  The width an image shows at: an inline style width beats the attribute,
  as in a browser, and a relative one leaves the image fluid.
*/
function imageWidth(image: Element): number | undefined {
  const declarations = styleDeclarations(image.attribs.style ?? "");
  const styleWidth = declarations.width?.trim();
  if (styleWidth !== undefined && styleWidth !== "" && styleWidth !== "auto") {
    const percent = /^(\d+(?:\.\d+)?)%$/.exec(styleWidth);
    return percent === null ? safeDimension(styleWidth) : fluidImageWidth(image, Number(percent[1]));
  }
  return safeDimension(image.attribs.width) ?? safeDimension(declarations["max-width"]);
}

/*
  HTML places an image at the left of its box. A centering margin, a float
  or the alignment its cells give it moves it.
*/
function imageAlign(image: Element, outer: Element, context: ConversionContext): { align: HorizontalAlign } {
  const declarations = styleDeclarations(image.attribs.style ?? "");
  const margin = declarations.margin ?? "";
  const isAutoCentered =
    /^\S+\s+auto(?:\s|$)/.test(margin.trim()) || margin.trim() === "auto" ||
    ((declarations["margin-left"] ?? "").trim() === "auto" && (declarations["margin-right"] ?? "").trim() === "auto");
  if (isAutoCentered) return { align: "center" };
  const floated = (image.attribs.align ?? declarations.float ?? "").trim().toLowerCase();
  if (floated === "left" || floated === "right") return { align: floated };
  /*
    A table placed left, center or right carries the image with it.
  */
  return { align: readInheritedAlign(outer, context, true) ?? "left" };
}

/*
  ---------------------------------------------------------------------------
  Layout: tables, rows and cells
  ---------------------------------------------------------------------------
*/

function tableRows(table: Element): Element[] {
  return table.children.flatMap((child) => {
    if (child.type !== "tag") return [];
    const name = child.name.toLowerCase();
    if (name === "tr") return [child];
    if (name === "tbody" || name === "thead" || name === "tfoot") return child.children.filter((row): row is Element => row.type === "tag" && row.name.toLowerCase() === "tr");
    return [];
  });
}

function cellsOf(row: Element): Element[] {
  return row.children.filter((child): child is Element => child.type === "tag" && ["td", "th"].includes(child.name.toLowerCase()));
}

/*
  The cells of a row in a table that declares no width. Such a table shrinks
  to its content, and a browser gives an empty cell in it no width unless
  the cell declares one or draws a box, so it takes no part in the layout.
  Foundation-style emails put an empty "expander" cell beside every content
  cell; counting it made the content a shrink-to-fit column whose copy
  never wrapped.
*/
function occupiedCellsOf(row: Element, context: ConversionContext): Element[] {
  const cells = cellsOf(row);
  const occupied = cells.filter((cell) => {
    if (hasVisibleContent(cell)) return true;
    const declared =
      pixelValue(cell.attribs.width) ?? pixelValue(styleDeclarations(cell.attribs.style ?? "").width) ?? pixelValue(readComputedStyles(cell, context, SAFE_CSS_PROPERTIES).width);
    if (declared !== undefined && declared > 0) return true;
    const box = readCellBox(cell, context);
    return hasSurface(box.surface) || hasPadding(box) || box.minHeight !== undefined;
  });
  return occupied.length > 0 ? occupied : cells;
}

/*
  A table placed straight inside a table, with no row or cell around it,
  is malformed; browsers lift it out ahead of the table and show it.
*/
function liftedTables(table: Element): Element[] {
  return table.children.filter((child): child is Element => child.type === "tag" && child.name.toLowerCase() === "table");
}

/*
  Where a table sits when it is narrower than its container: its align
  attribute, a centering margin, or the align attribute of the cells
  around it. HTML puts it at the left otherwise.
*/
function tableAlign(table: Element): HorizontalAlign {
  const own = (table.attribs.align ?? "").toLowerCase();
  if (own === "left" || own === "center" || own === "right") return own;
  const declarations = styleDeclarations(table.attribs.style ?? "");
  if (/(?:^|\s)auto(?:\s|$)/.test(declarations.margin ?? "") || (declarations["margin-left"] === "auto" && declarations["margin-right"] === "auto")) return "center";
  for (let node = parentElement(table); node !== null; node = parentElement(node)) {
    const name = node.name.toLowerCase();
    if (name === "center") return "center";
    const align = (node.attribs.align ?? "").toLowerCase();
    if (name !== "table" && (align === "left" || align === "center" || align === "right")) return align;
    if (name === "table") break;
  }
  return "left";
}

interface Placement {
  /*
    Pixel width when the table is narrower than the space it sits in.
  */
  width?: number;
  /*
    No width declared anywhere: the table shrinks to its content.
  */
  isShrink: boolean;
  align: HorizontalAlign;
}

/*
  A table's width against the space it sits in. Percentages are of that
  space; a table that declares no width but whose cells all declare pixel
  widths is as wide as they add up to.
*/
function tablePlacement(table: Element, box: BoxStyle, rows: Element[], available: number): Placement {
  let width: number | undefined;
  if (box.width !== undefined) {
    width = "px" in box.width ? box.width.px : Math.round((available * Math.min(100, box.width.percent)) / 100);
  } else {
    const rowWidths = rows.map((row) => {
      const widths = cellsOf(row).map((cell) => pixelValue(cell.attribs.width) ?? pixelValue(styleDeclarations(cell.attribs.style ?? "").width));
      return widths.length > 0 && widths.every((value) => value !== undefined) ? widths.reduce((sum, value) => sum! + value!, 0)! : undefined;
    });
    if (rowWidths.length > 0 && rowWidths.every((value) => value !== undefined)) width = Math.max(...(rowWidths as number[]));
  }
  const isShrink = width === undefined;
  return {
    ...(width !== undefined && width < available - 1 ? { width: Math.round(width) } : {}),
    isShrink,
    align: tableAlign(table),
  };
}

/*
  Space between cells: the cellspacing attribute or border-spacing.
*/
function readCellSpacing(table: Element, context: ConversionContext): number {
  const spacing = pixelValue(table.attribs.cellspacing) ?? pixelValue(uniformToken(readComputedStyles(table, context, SAFE_CSS_PROPERTIES)["border-spacing"]));
  return spacing === undefined ? 0 : Math.min(80, Math.round(spacing));
}

/*
  Each cell's share of its row: from the widths the cells declare (all in
  percent or all in pixels), else equal. Pixel cells beside open ones keep
  their pixels and the open cells share the rest of the row's measured
  width.
*/
/*
  The width a cell declares: any CSS width (inline or from the stylesheet)
  wins over the width attribute, as in browsers.
*/
function declaredCellWidth(cell: Element, context: ConversionContext): string {
  const declared = (context.computedStyles.get(cell)?.width ?? cell.attribs.width ?? /(?:^|;)\s*width\s*:\s*([^;]+)/i.exec(cell.attribs.style ?? "")?.[1] ?? "").trim();
  if (declared !== "") return declared;
  const intrinsic = intrinsicFixedWidth(cell, context);
  return intrinsic === undefined ? "" : `${intrinsic}px`;
}

/*
  The width a cell with no declared width is held to by what it holds
  alone: one table whose cells all have pixel widths, or one image with a
  width, plus the cell's own side padding. Browsers size such a cell to
  that content and give the rest of the row to its open neighbors, rather
  than splitting the row evenly.
*/
function intrinsicFixedWidth(cell: Element, context: ConversionContext): number | undefined {
  const children = cell.children.filter((child) => child.type === "tag" || (child.type === "text" && child.data.replace(/\u00a0/g, " ").trim().length > 0));
  if (children.length !== 1 || children[0]!.type !== "tag") return undefined;
  const only = children[0] as Element;
  const name = only.name.toLowerCase();
  let content: number | undefined;
  if (name === "img") {
    /*
      Only a set width holds the cell; a max-width lets the image shrink.
    */
    content = safeDimension(only.attribs.width) ?? pixelValue(styleDeclarations(only.attribs.style ?? "").width);
  } else if (name === "table") {
    const tableWidth = pixelValue(only.attribs.width);
    const rows = tableRows(only);
    const firstRowCells = rows.length > 0 ? rows[0]!.children.filter((child): child is Element => child.type === "tag" && ["td", "th"].includes(child.name.toLowerCase())) : [];
    const cellWidths = firstRowCells.map((inner) => pixelValue((context.computedStyles.get(inner)?.width ?? inner.attribs.width ?? "").trim()));
    content = tableWidth ?? (firstRowCells.length > 0 && cellWidths.every((width) => width !== undefined) ? cellWidths.reduce((sum, width) => sum! + width!, 0) : undefined);
  }
  if (content === undefined || content <= 0) return undefined;
  const padding = readPaddingValues(cell, context);
  return Math.round(content + (padding.left ?? 0) + (padding.right ?? 0));
}

function cellWidthShares(cells: Element[], available: number, context: ConversionContext): number[] {
  const equal = cells.map(() => Math.round((1000 / Math.max(cells.length, 1))) / 10);
  if (cells.length < 2) return cells.map(() => 100);
  const declared = cells.map((cell) => declaredCellWidth(cell, context));
  const percents = declared.map((value) => /^(\d+(?:\.\d+)?)%$/.exec(value)?.[1]);
  const pixels = declared.map((value) => /^(\d+(?:\.\d+)?)(?:px)?$/.exec(value)?.[1]);
  const isPixelLayout = declared.every((value, index) => value === "" || value === "auto" || pixels[index] !== undefined);
  if (isPixelLayout && pixels.some((value) => value === undefined) && pixels.some((value) => value !== undefined)) {
    const fixed = pixels.reduce((sum, value) => sum + (value === undefined ? 0 : Number(value)), 0);
    const openCount = pixels.filter((value) => value === undefined).length;
    const open = Math.max(1, (available - fixed) / openCount);
    const widths = pixels.map((value) => (value === undefined ? open : Number(value)));
    const total = widths.reduce((sum, value) => sum + value, 0);
    return widths.map((value) => Math.max(1, Math.round((value / total) * 1000) / 10));
  }
  const isPercentLayout = declared.every((value, index) => value === "" || value === "auto" || percents[index] !== undefined);
  if (isPercentLayout && percents.some((value) => value === undefined) && percents.some((value) => value !== undefined)) {
    /*
      Percent cells beside open ones: the open cells share what is left.
    */
    const fixed = percents.reduce((sum, value) => sum + (value === undefined ? 0 : Number(value)), 0);
    const openCount = percents.filter((value) => value === undefined).length;
    const open = Math.max(1, (100 - fixed) / openCount);
    const widths = percents.map((value) => (value === undefined ? open : Math.max(0.1, Number(value))));
    const total = widths.reduce((sum, value) => sum + value, 0);
    return widths.map((value) => Math.max(1, Math.round((value / total) * 1000) / 10));
  }
  const values = percents.every((value) => value !== undefined) ? percents : pixels.every((value) => value !== undefined) ? pixels : null;
  if (values === null) return declared.every((value) => value === "" || value === "auto") ? paddedMinimumShares(cells, available, context) ?? equal : equal;
  const numbers = values.map(Number);
  const total = numbers.reduce((sum, value) => sum + value, 0);
  if (total <= 0 || numbers.some((value) => value <= 0)) return equal;
  return numbers.map((value) => Math.max(1, Math.round((value / total) * 1000) / 10));
}

/*
  Open cells are split evenly, unless that would leave
  one narrower than its side padding plus its longest word. A browser never
  squeezes a cell below that, so such a cell gets its minimum first and the
  others share what is left. Undefined when the even split already fits.
*/
function paddedMinimumShares(cells: Element[], available: number, context: ConversionContext): number[] | undefined {
  if (available <= 0) return undefined;
  const minimums = cells.map((cell) => {
    const padding = readPaddingValues(cell, context);
    const side = (padding.left ?? 0) + (padding.right ?? 0);
    const fontSize = Number.parseFloat(context.computedStyles.get(cell)?.["font-size"] ?? "") || 16;
    const words = textContent(cell.children).replace(/\u00a0/g, " ").trim().split(/\s+/).filter(Boolean);
    const longest = words.reduce((most, word) => Math.max(most, word.length), 0);
    return side + longest * fontSize * 0.6;
  });
  const even = available / cells.length;
  if (minimums.every((minimum) => minimum <= even)) return undefined;
  const total = minimums.reduce((sum, minimum) => sum + minimum, 0);
  if (total >= available) return minimums.map((minimum) => Math.max(1, Math.round((minimum / total) * 1000) / 10));
  const spare = (available - total) / cells.length;
  return minimums.map((minimum) => Math.max(1, Math.round(((minimum + spare) / available) * 1000) / 10));
}

function createRow(parentId: string, properties: Record<string, unknown>, context: ConversionContext): string {
  const rowId = context.ids.next("row");
  context.document[rowId] = { id: rowId, type: "row", parentId, childrenIds: [], properties } as never;
  appendChild(parentId, rowId, context);
  return rowId;
}

function createColumn(rowId: string, properties: Record<string, unknown>, context: ConversionContext, source?: Element): string {
  const columnId = context.ids.next("column");
  /*
    Columns keep whole pixels from 1 to 800. Design tools export widths such
    as max-width:316.2px, and every path that measures one ends here, so the
    width is settled once rather than at each measurement.
  */
  const width = properties.width;
  const settled = typeof width === "number" ? { ...properties, width: Math.max(1, Math.min(800, Math.round(width))) } : properties;
  context.document[columnId] = { id: columnId, type: "column", parentId: rowId, childrenIds: [], properties: settled } as never;
  appendChild(rowId, columnId, context);
  if (source !== undefined) context.columnSources.set(columnId, source);
  return columnId;
}

/*
  Whether a node is all its ancestor holds: the only element or text on
  every level between them.
*/
function isSoleDescendant(node: Element, ancestor: Element): boolean {
  for (let current: Element = node; current !== ancestor; ) {
    const parent = parentElement(current);
    if (parent === null) return false;
    const significant = parent.children.filter((child) => child.type === "tag" || (child.type === "text" && child.data.replace(/\u00a0/g, " ").trim().length > 0));
    if (significant.length !== 1 || significant[0] !== current) return false;
    current = parent;
  }
  return true;
}

/*
  A box around content that is not a row of cells (a filled or outlined
  table, a styled div): one row holding one column that carries the box.
  Null when another row would nest deeper than the editor allows.
*/
function boxedColumn(
  parentId: string,
  depth: number,
  box: BoxStyle,
  placement: { width?: number | "fit"; align?: HorizontalAlign },
  context: ConversionContext,
  source?: Element,
): string | null {
  if (depth >= MAX_NESTED_ROW_DEPTH) return null;
  const rowId = createRow(parentId, placement.width === undefined || placement.align === undefined ? {} : { align: placement.align }, context);
  return createColumn(
    rowId,
    {
      ...(placement.width === undefined ? { widthPercent: 100 } : { width: placement.width }),
      ...boxProperties(box),
      ...(box.verticalAlign === undefined || box.verticalAlign === "top" ? {} : { verticalAlign: box.verticalAlign }),
    },
    context,
    source,
  );
}

function convertTableInto(table: Element, parentId: string, depth: number, available: number, context: ConversionContext): void {
  for (const lifted of liftedTables(table)) convertTableInto(lifted, parentId, depth, available, context);
  const rows = tableRows(table);
  if (rows.length === 0) return;
  if (depth >= MAX_NESTED_ROW_DEPTH) {
    /*
      Another row would nest deeper than the editor allows: the cells'
      content goes into the column in reading order.
    */
    for (const row of rows) for (const cell of cellsOf(row)) convertCellContent(cell, parentId, depth, available, context);
    return;
  }
  const box = readBoxStyle(table, context);
  const placement = tablePlacement(table, box, rows, available);
  const gap = readCellSpacing(table, context);
  const isSingleCell = rows.length === 1 && (placement.isShrink ? occupiedCellsOf(rows[0]!, context) : cellsOf(rows[0]!)).length === 1;
  const isPlaced = placement.width !== undefined || (placement.isShrink && !isSingleCell);
  if (hasSurface(box.surface) && (rows.length > 1 || (isPlaced && !isSingleCell))) {
    /*
      A drawn table of several rows, or a narrow one of several cells: its
      box wraps them as one column, and each table row becomes a row in it.
    */
    const columnId = boxedColumn(parentId, depth, box, isPlaced ? { width: placement.width ?? "fit", align: placement.align } : {}, context, table);
    if (columnId === null) return;
    if (gap > 0 && rows.length > 1) (context.document[columnId] as { properties: Record<string, unknown> }).properties.gap = gap;
    const inner = (placement.width ?? available) - sidePadding(box.padding) - borderWidth(box.surface);
    for (const row of rows) convertRowInto(row, columnId, depth + 1, inner, { placement: { isShrink: false, align: "left" }, gap }, context);
    return;
  }
  for (const row of rows) {
    convertRowInto(row, parentId, depth, available, { placement, gap, ...(rows.length === 1 ? { tableBox: box } : {}) }, context);
  }
}

/*
  A gutter cell: nothing in it but a non-breaking space, nothing drawn and
  a small fixed width. Builders put one between two columns as the space
  between them (a menu's links, a logo and its nav). The width it declares
  is the gap.
*/
function gutterWidth(cell: Element, context: ConversionContext): number | null {
  const width = pixelValue(cell.attribs.width) ?? pixelValue(styleDeclarations(cell.attribs.style ?? "").width);
  if (width === undefined || width < 1 || width > 80) return null;
  if (textContent(cell.children).length > 0 || imageDescendants(cell).length > 0) return null;
  const hasElements = cell.children.some((child) => child.type === "tag" && child.name.toLowerCase() !== "br");
  if (hasElements || hasSurface(readCellBox(cell, context).surface)) return null;
  return width;
}

/*
  The row's cells without the gutters between them, and the gap those
  gutters stood for. Gutters at the row's edges are left alone: they pad
  rather than separate.
*/
function withoutGutters(cells: Element[], context: ConversionContext): { cells: Element[]; gutter: number } {
  if (cells.length < 3) return { cells, gutter: 0 };
  const widths = cells.map((cell) => gutterWidth(cell, context));
  const innerGutters = widths.map((width, index) => (width !== null && index > 0 && index < cells.length - 1 && widths[index - 1] === null && widths[index + 1] === null ? width : null));
  const gutters = innerGutters.filter((width): width is number => width !== null);
  if (gutters.length === 0) return { cells, gutter: 0 };
  return {
    cells: cells.filter((_, index) => innerGutters[index] === null),
    gutter: Math.round(gutters.reduce((sum, width) => sum + width, 0) / gutters.length),
  };
}

function convertRowInto(
  row: Element,
  parentId: string,
  depth: number,
  available: number,
  { placement, gap: cellSpacing, tableBox }: { placement: Placement; gap: number; tableBox?: BoxStyle },
  context: ConversionContext,
): void {
  const { cells, gutter } = withoutGutters(placement.isShrink ? occupiedCellsOf(row, context) : cellsOf(row), context);
  const gap = cellSpacing + (gutter > 0 ? gutter + cellSpacing : 0);
  if (cells.length === 0) return;
  const rowBox = readBoxStyle(row, context);
  const surface = { ...(tableBox !== undefined && hasSurface(tableBox.surface) ? tableBox.surface : {}), ...(hasSurface(rowBox.surface) ? rowBox.surface : {}) };
  const minHeight = rowBox.minHeight ?? tableBox?.minHeight;
  const cellBoxes = cells.map((cell) => readCellBox(cell, context));
  const isPlaced = placement.width !== undefined || (placement.isShrink && cells.length > 1);
  if (cells.length === 1) {
    const cellBox = cellBoxes[0]!;
    /*
      A lone image carries its own width and placement, so a narrow cell
      around it adds nothing.
    */
    const isLoneImage = textContent(cells[0]!.children).length === 0 && imageDescendants(cells[0]!).length === 1;
    const isPlain =
      !hasSurface(surface) && !hasSurface(cellBox.surface) && !hasPadding(cellBox) && cellBox.minHeight === undefined && minHeight === undefined && (placement.width === undefined || isLoneImage);
    if (isPlain) {
      /*
        A cell that draws nothing and adds no space only wraps its content.
      */
      convertCellContent(cells[0]!, parentId, depth, available, context);
      return;
    }
    const parent = context.document[parentId] as { type: string; childrenIds: string[]; properties: Record<string, unknown> } | undefined;
    const source = context.columnSources.get(parentId);
    const table = tableOf(row);
    const isPaddingOnly =
      !hasSurface(surface) && !hasSurface(cellBox.surface) && cellBox.minHeight === undefined && minHeight === undefined && placement.width === undefined;
    if (isPaddingOnly && parent?.type === "column" && parent.childrenIds.length === 0 && source !== undefined && table !== null && isSoleDescendant(table, source) && tableRows(table).length === 1) {
      /*
        A cell that only pads the whole content of a column: nested
        padding adds up, so it goes on that column.
      */
      for (const [side, value] of Object.entries(cellBox.padding)) {
        parent.properties[side] = Number(parent.properties[side] ?? 0) + value;
      }
      convertCellContent(cells[0]!, parentId, depth, Math.max(1, available - sidePadding(cellBox.padding)), context);
      return;
    }
    const innerTable = soleTable(cells[0]!, available - sidePadding(cellBox.padding), context);
    if (isPaddingOnly && parent !== undefined && innerTable !== null && depth < MAX_NESTED_ROW_DEPTH && willBecomeOneRow(innerTable, context)) {
      /*
        A cell that only pads one table: the padding goes on the row that
        table becomes, rather than on a row of its own around it.
      */
      const before = parent.childrenIds.length;
      convertTableInto(innerTable, parentId, depth, Math.max(1, available - sidePadding(cellBox.padding)), context);
      const added = parent.childrenIds.slice(before);
      const addedRow = added.length === 1 ? (context.document[added[0]!] as { type: string; properties: Record<string, unknown> }) : undefined;
      if (addedRow?.type === "row") {
        for (const [side, value] of Object.entries(cellBox.padding)) addedRow.properties[side] = Number(addedRow.properties[side] ?? 0) + value;
      }
      return;
    }
  }
  if (depth >= MAX_NESTED_ROW_DEPTH) {
    for (const cell of cells) convertCellContent(cell, parentId, depth, available, context);
    return;
  }
  /*
    A row narrower than its space is placed as a group. Its box would span
    the whole width on the row, so a single cell carries it instead.
  */
  const isSurfaceOnColumn = isPlaced && cells.length === 1;
  const rowId = createRow(
    parentId,
    {
      ...(isSurfaceOnColumn ? {} : surface),
      ...(isPlaced ? { align: placement.align } : {}),
      ...(gap > 0 && cells.length > 1 ? { gap } : {}),
      ...(minHeight === undefined || isSurfaceOnColumn ? {} : { minHeight }),
    },
    context,
  );
  const rowWidth = (placement.width ?? available) - (isSurfaceOnColumn ? 0 : borderWidth(surface)) - gap * (cells.length - 1);
  const shares = cellWidthShares(cells, rowWidth, context);
  cells.forEach((cell, index) => {
    const cellBox = cellBoxes[index]!;
    const share = shares[index]!;
    const pixels = Math.round((share * rowWidth) / 100);
    const declaredPixels = pixelValue(declaredCellWidth(cell, context));
    const width: number | "fit" | undefined = !isPlaced ? undefined : placement.width !== undefined ? pixels : declaredPixels ?? "fit";
    const verticalAlign = cellBox.verticalAlign ?? (cells.length > 1 || cellBox.minHeight !== undefined ? "middle" : undefined);
    const columnId = createColumn(
      rowId,
      {
        ...(width === undefined ? { widthPercent: share } : { width: typeof width === "number" ? Math.max(1, Math.min(800, width)) : width }),
        ...(isSurfaceOnColumn ? { ...surface, ...(minHeight === undefined ? {} : { minHeight }) } : {}),
        ...boxProperties(cellBox),
        /*
          HTML centers a cell's content vertically unless it says otherwise.
        */
        ...(verticalAlign === undefined || verticalAlign === "top" ? {} : { verticalAlign }),
      },
      context,
      cell,
    );
    const columnWidth = (typeof width === "number" ? width : pixels) - sidePadding(cellBox.padding) - borderWidth(cellBox.surface);
    convertCellContent(cell, columnId, depth + 1, Math.max(1, columnWidth), context);
  });
}

/*
  The one table an element holds, through wrappers that draw nothing.
*/
function soleTable(element: Element, available: number, context: ConversionContext): Element | null {
  let current = element;
  for (let depth = 0; depth < 8; depth++) {
    const significant = current.children.filter((child) => child.type === "tag" || (child.type === "text" && child.data.replace(/\u00a0/g, " ").trim().length > 0));
    if (significant.length !== 1 || significant[0]!.type !== "tag") return null;
    const only = significant[0] as Element;
    const name = only.name.toLowerCase();
    if (name === "table") return only;
    const box = readBoxStyle(only, context);
    const isNarrow = box.width !== undefined && ("px" in box.width ? box.width.px < available - 1 : box.width.percent < 100);
    if (!["div", "center", "span"].includes(name) || hasSurface(box.surface) || hasPadding(box) || isNarrow) return null;
    current = only;
  }
  return null;
}

/*
  Whether a table turns into exactly one row where it is placed: a drawn
  table (its box wraps its rows), or one table row that is not a lone cell
  drawing nothing.
*/
function willBecomeOneRow(table: Element, context: ConversionContext): boolean {
  const rows = tableRows(table);
  if (liftedTables(table).length > 0 || rows.length === 0) return false;
  const box = readBoxStyle(table, context);
  if (hasSurface(box.surface) && rows.length > 1) return true;
  if (rows.length !== 1) return false;
  const cells = box.width === undefined ? occupiedCellsOf(rows[0]!, context) : cellsOf(rows[0]!);
  if (cells.length > 1) return true;
  if (cells.length === 0) return false;
  const cellBox = readCellBox(cells[0]!, context);
  return hasSurface(box.surface) || hasSurface(readBoxStyle(rows[0]!, context).surface) || hasSurface(cellBox.surface) || hasPadding(cellBox) || cellBox.minHeight !== undefined || box.minHeight !== undefined;
}

/*
  A cell's content: a spacer when it is an empty cell of a set height,
  one text block when it holds inline copy, otherwise its children.
*/
function convertCellContent(cell: Element, parentId: string, depth: number, available: number, context: ConversionContext): void {
  const spacerId = spacerFromCell(cell, parentId, context);
  if (spacerId !== null) {
    appendChild(parentId, spacerId, context);
    return;
  }
  if (shouldConvertCellAsRichText(cell)) {
    const textBlockId = textBlockFromElement(cell, context);
    if (textBlockId !== null) {
      /*
        The cell's padding and fill are on the column (or were nothing);
        kept on the text as well, they would count twice.
      */
      const textProperties = (context.document[textBlockId] as { properties: Record<string, unknown> }).properties;
      for (const side of ["paddingTop", "paddingRight", "paddingLeft"]) delete textProperties[side];
      if (["td", "th"].includes(cell.name.toLowerCase())) delete textProperties.backgroundColor;
      appendChild(parentId, textBlockId, context);
      return;
    }
  }
  if (convertInlineImages(cell, parentId, depth, context)) return;
  convertContent(cell.children, parentId, depth, available, context);
}

/*
  Images set inline next to each other (a row of social icons in one
  cell) flow side by side in HTML: a row of columns that fit each image,
  placed where the cell aligns them.
*/
function convertInlineImages(element: Element, parentId: string, depth: number, context: ConversionContext): boolean {
  if (depth >= MAX_NESTED_ROW_DEPTH) return false;
  const items: Element[] = [];
  /*
    Line breaks before the images or after them only add blank lines
    (cells often pad a row of icons that way); one between them would
    break the row, so it still disqualifies the run.
  */
  let breaksBefore = 0;
  let breaksAfter = 0;
  let isSpaced = false;
  let hasPendingSpace = false;
  for (const child of element.children) {
    if (child.type === "text" && child.data.replace(/ /g, " ").trim().length === 0) {
      if (items.length > 0 && child.type === "text" && child.data.length > 0) hasPendingSpace = true;
      continue;
    }
    if (child.type === "comment") continue;
    if (child.type !== "tag") return false;
    const name = child.name.toLowerCase();
    if (name === "br") {
      if (items.length === 0) breaksBefore += 1;
      else breaksAfter += 1;
      continue;
    }
    if (breaksAfter > 0) return false;
    const isImage = name === "img" || (name === "a" && imageDescendants(child).length === 1 && textContent(child.children).length === 0);
    if (!isImage) return false;
    const image = name === "a" ? imageDescendants(child)[0]! : child;
    if (/(?:^|;)\s*display\s*:\s*block/i.test(image.attribs.style ?? "")) return false;
    if (hasPendingSpace) isSpaced = true;
    items.push(child);
  }
  if (items.length < 2) return false;
  const parsedSize = Number.parseFloat(context.computedStyles.get(element)?.["font-size"] ?? "");
  const fontSize = Number.isFinite(parsedSize) ? parsedSize : 16;
  function blankLines(count: number): void {
    if (count <= 0 || Math.round(count * fontSize * 1.2) < 4) return;
    const spacerId = context.ids.next("spacer");
    context.document[spacerId] = { id: spacerId, type: "spacer", parentId, childrenIds: [], properties: { height: Math.round(count * fontSize * 1.2) } } as never;
    appendChild(parentId, spacerId, context);
  }
  blankLines(breaksBefore);
  /*
    Whitespace between inline images draws one space, about a quarter of
    the font size wide; images written back to back touch.
  */
  const rowId = createRow(parentId, { align: readInheritedAlign(items[0]!, context) ?? "left", gap: isSpaced ? Math.round(fontSize * 0.25) : 0 }, context);
  for (const item of items) {
    /*
      A "fit" column is a 1% cell that shrinks to its content, and an image
      capped at max-width:100% inside it shrinks with it to nothing. An
      image with a known width gets a column that wide instead.
    */
    const image = item.name.toLowerCase() === "a" ? imageDescendants(item)[0]! : item;
    const columnId = createColumn(rowId, { width: imageWidth(image) ?? "fit" }, context);
    const imageId = addLeaf(item, columnId, context);
    if (imageId !== null) appendChild(columnId, imageId, context);
  }
  /*
    The first break after the images ends their line; each one after it
    adds a blank line.
  */
  blankLines(breaksAfter - 1);
  return true;
}

const INLINE_TAGS = new Set(["a", "abbr", "b", "br", "code", "del", "em", "font", "i", "label", "mark", "s", "small", "span", "strike", "strong", "sub", "sup", "u"]);

function isInlineNode(node: ChildNode): boolean {
  if (node.type === "text") return true;
  if (node.type !== "tag") return node.type === "comment";
  return INLINE_TAGS.has(node.name.toLowerCase()) && !hasStructuralDescendant(node) && !hasBlockChildren(node);
}

/*
  Text and inline elements that sit between block-level siblings form a
  paragraph of their own (CSS's anonymous block box). Read node by node,
  their loose text would be lost.
*/
function inlineRunParagraph(run: ChildNode[], context: ConversionContext): Element | null {
  const significant = run.filter((node) => node.type === "tag" ? node.name.toLowerCase() !== "br" : node.type === "text" && node.data.replace(/\u00a0/g, " ").trim().length > 0);
  const hasLooseText = significant.some((node) => node.type === "text");
  if (!hasLooseText && significant.length <= 1) return null;
  if (textContent(run).length === 0) return null;
  const parent = (run[0] as ChildNode & { parent?: Element | null }).parent ?? null;
  const paragraph = { type: "tag", name: "div", attribs: {}, children: run, parent } as unknown as Element;
  const inherited = parent === null ? {} : context.computedStyles.get(parent) ?? {};
  context.computedStyles.set(paragraph, Object.fromEntries(Object.entries(inherited).filter(([property]) => INHERITED_CSS_PROPERTIES.has(property))));
  return paragraph;
}

/*
  Several inline elements side by side with text (a menu of links, spans
  of copy) are one line in a browser, so they are one paragraph. Links
  that draw a button box or hold an image stay blocks of their own.
*/
function isInlineTextLine(nodes: ChildNode[], context: ConversionContext): boolean {
  const tags = nodes.filter((node): node is Element => node.type === "tag" && node.name.toLowerCase() !== "br");
  return (
    tags.length >= 2 &&
    textContent(nodes).length > 0 &&
    tags.every((tag) => isInlineNode(tag) && imageDescendants(tag).length === 0 && textContent(tag.children).length > 0) &&
    !tags.some((tag) => tag.name.toLowerCase() === "a" && readButtonBox(tag, context) !== null)
  );
}

/*
  Placeholders for line breaks that stand alone between blocks, with the
  height of the blank lines they make. Each such <br> is an empty line box
  in the browser, one line of the surrounding text tall.
*/
const BLANK_LINES = new WeakMap<Element, number>();

function blankLinesOf(run: ChildNode[], context: ConversionContext): Element | null {
  const sole = run.length === 1 && run[0]!.type === "tag" ? (run[0] as Element) : null;
  if (sole !== null && BLANK_LINES.has(sole)) return sole;
  let breaks = 0;
  for (const node of run) {
    if (node.type === "comment" || (node.type === "text" && node.data.trim().length === 0 && !node.data.includes("\u00a0"))) continue;
    if (node.type === "tag" && node.name.toLowerCase() === "br") {
      breaks += 1;
      continue;
    }
    return null;
  }
  if (breaks === 0) return null;
  const parent = (run[0] as ChildNode & { parent?: Element | null }).parent ?? null;
  const styles = parent === null ? {} : context.computedStyles.get(parent) ?? {};
  /*
    A cell set to font-size 0 or line-height 0 (builders do this around
    layout tables) draws its breaks with no height at all.
  */
  const parsedSize = Number.parseFloat(styles["font-size"] ?? "");
  const fontSize = Number.isFinite(parsedSize) ? parsedSize : 16;
  const lineHeight = styles["line-height"];
  const parsedLine = lineHeight === undefined ? Number.NaN : Number.parseFloat(lineHeight);
  const linePx = lineHeight === undefined || !Number.isFinite(parsedLine) ? fontSize * 1.2 : lineHeight.endsWith("px") ? parsedLine : fontSize * parsedLine;
  const height = Math.round(breaks * linePx);
  if (height < 4 || height > 200) return null;
  const placeholder = { type: "tag", name: "br", attribs: {}, children: [], parent } as unknown as Element;
  BLANK_LINES.set(placeholder, height);
  return placeholder;
}

function convertContent(nodes: ChildNode[], parentId: string, depth: number, available: number, context: ConversionContext): void {
  const hasBlockSibling = nodes.some((node) => !isInlineNode(node));
  if (!hasBlockSibling && isInlineTextLine(nodes, context)) {
    const paragraph = inlineRunParagraph(nodes, context);
    if (paragraph !== null) {
      convertContent([paragraph], parentId, depth, available, context);
      return;
    }
  }
  if (hasBlockSibling) {
    const grouped: ChildNode[] = [];
    let run: ChildNode[] = [];
    function flush() {
      const blank = run.length === 0 ? null : blankLinesOf(run, context);
      const paragraph = run.length === 0 || blank !== null ? null : inlineRunParagraph(run, context);
      grouped.push(...(blank !== null ? [blank] : paragraph === null ? run : [paragraph]));
      run = [];
    }
    for (const node of nodes) {
      if (isInlineNode(node)) run.push(node);
      else {
        flush();
        grouped.push(node);
      }
    }
    flush();
    if (grouped.length !== nodes.length || grouped.some((node, index) => node !== nodes[index])) {
      convertContent(grouped.filter((node) => node.type === "tag"), parentId, depth, available, context);
      return;
    }
  }
  for (const node of nodes) {
    if (node.type !== "tag") continue;
    const blankHeight = BLANK_LINES.get(node);
    if (blankHeight !== undefined) {
      const spacerId = context.ids.next("spacer");
      context.document[spacerId] = { id: spacerId, type: "spacer", parentId, childrenIds: [], properties: { height: blankHeight } } as never;
      appendChild(parentId, spacerId, context);
      continue;
    }
    const name = node.name.toLowerCase();
    if (ACTIVE_TAGS.has(name)) {
      context.report.unsupportedFeatures.add(name);
      warn(context.report, "active-content-removed", `<${name}> was removed from the import.`);
      continue;
    }
    if (name === "table") {
      convertTableInto(node, parentId, depth, available, context);
      continue;
    }
    if (name === "tbody" || name === "thead" || name === "tfoot" || name === "tr") {
      convertContent(node.children, parentId, depth, available, context);
      continue;
    }
    if (name === "td" || name === "th") {
      convertCellContent(node, parentId, depth, available, context);
      continue;
    }
    if (name === "div" || name === "center") {
      const spacerId = spacerFromCell(node, parentId, context);
      if (spacerId !== null) {
        appendChild(parentId, spacerId, context);
        continue;
      }
      const box = readBoxStyle(node, context);
      const isDrawn = ["backgroundGradient", "backgroundImageUrl", "borderSize", "shadow"].some((key) => box.surface[key] !== undefined);
      const declared = box.width === undefined ? undefined : "px" in box.width ? box.width.px : Math.round((available * box.width.percent) / 100);
      const isNarrow = declared !== undefined && declared < available - 1;
      if (hasStructuralDescendant(node) || hasBlockChildren(node) || isDrawn) {
        if (hasSurface(box.surface) || hasPadding(box) || isNarrow || box.minHeight !== undefined) {
          const columnId = boxedColumn(parentId, depth, box, isNarrow ? { width: declared, align: tableAlign(node) } : {}, context, node);
          if (columnId !== null) {
            const inner = (isNarrow ? declared! : available) - sidePadding(box.padding) - borderWidth(box.surface);
            if (!convertInlineImages(node, columnId, depth + 1, context)) convertContent(node.children, columnId, depth + 1, Math.max(1, inner), context);
            continue;
          }
        }
        if (!convertInlineImages(node, parentId, depth, context)) convertContent(node.children, parentId, depth, available, context);
        continue;
      }
    }
    if (["p", "span"].includes(name) && hasStructuralDescendant(node) && convertInlineImages(node, parentId, depth, context)) continue;
    const blockId = addLeaf(node, parentId, context, available);
    if (blockId !== null) {
      appendChild(parentId, blockId, context);
      continue;
    }
    if (!["img", "hr"].includes(name)) convertContent(node.children, parentId, depth, available, context);
  }
}

/*
  ---------------------------------------------------------------------------
  Sections: the email's bands
  ---------------------------------------------------------------------------

  Only the outermost layout becomes sections. A table or cell that only
  stacks other tables, and draws nothing a section cannot (a fill that is
  not inset, side padding), is walked through: its fill and padding pass
  to the sections below it. Everything else becomes one section, inside
  which tables nest as rows.
*/

interface BandState {
  /*
    Inside the email's content area (at or below a box as wide as the
    measured content width), rather than in the page around it.
  */
  isInsideContent: boolean;
  paddingLeft: number;
  paddingRight: number;
  fillColor?: string;
  bandColor?: string;
}

function hasTableDescendant(element: Element): boolean {
  return element.children.some((child) => child.type === "tag" && (child.name.toLowerCase() === "table" || hasTableDescendant(child)));
}

function isBandContainer(node: ChildNode): node is Element {
  if (node.type !== "tag") return false;
  const name = node.name.toLowerCase();
  return name === "table" || (!["tbody", "thead", "tfoot", "tr"].includes(name) && hasTableDescendant(node));
}

function availableWidth(state: BandState, context: ConversionContext): number {
  return Math.max(1, context.contentWidth - state.paddingLeft - state.paddingRight);
}

/*
  A box as wide as the content area: the email itself, centered in the
  page.
*/
function isContentBox(box: BoxStyle, context: ConversionContext): boolean {
  return box.width !== undefined && "px" in box.width && Math.abs(box.width.px - context.contentWidth) <= 1;
}

function canWalkThrough(element: Element, box: BoxStyle, state: BandState, isInside: boolean, context: ConversionContext): boolean {
  const surface = box.surface;
  if (["backgroundGradient", "backgroundImageUrl", "borderSize", "shadow"].some((key) => surface[key] !== undefined)) return false;
  /*
    A fill inset from the band's edges shows as a box, unless it is the
    color already there.
  */
  const isNewFill = surface.backgroundColor !== undefined && !isSameColor(surface.backgroundColor as string, state.fillColor);
  if (isNewFill && (surface.borderRadius !== undefined || (isInside && state.paddingLeft + state.paddingRight > 0))) return false;
  if (isInside && !isContentBox(box, context) && box.width !== undefined) {
    const width = "px" in box.width ? box.width.px : (availableWidth(state, context) * box.width.percent) / 100;
    if (width < availableWidth(state, context) - 1) return false;
  }
  const name = element.name.toLowerCase();
  if (name === "table") return true;
  const significant = element.children.filter((child) => child.type === "tag" || (child.type === "text" && child.data.replace(/ /g, " ").trim().length > 0));
  return significant.length > 0 && significant.every(isBandContainer);
}

function createSection(state: BandState, properties: Record<string, unknown>, context: ConversionContext): string {
  const sectionId = context.ids.next("section");
  context.document[sectionId] = {
    id: sectionId,
    type: "section",
    parentId: "root",
    childrenIds: [],
    properties: {
      ...(state.fillColor === undefined ? {} : { innerBackgroundColor: state.fillColor }),
      ...(state.bandColor === undefined ? {} : { outerBackgroundColor: state.bandColor }),
      ...(state.paddingLeft > 0 ? { paddingLeft: state.paddingLeft } : {}),
      ...(state.paddingRight > 0 ? { paddingRight: state.paddingRight } : {}),
      ...properties,
    },
  } as never;
  return sectionId;
}

/*
  A solid line a cell draws along its top or bottom edge, read from the
  computed styles so a stylesheet rule counts too.
*/
function edgeRule(element: Element, side: "top" | "bottom", context: ConversionContext): ReturnType<typeof borderRule> {
  const value = readComputedStyles(element, context, SAFE_CSS_PROPERTIES)[`border-${side}`];
  return value === undefined ? null : borderRule(`border-${side}:${value.replace(/!important/i, "")}`);
}

function isSameRule(first: ReturnType<typeof borderRule>, second: ReturnType<typeof borderRule>): boolean {
  return first !== null && second !== null && first.thickness === second.thickness && isSameColor(first.color, second.color);
}

/*
  A band of its own holding just the line, at the width of the box that
  drew it.
*/
function ruleSection(rule: NonNullable<ReturnType<typeof borderRule>>, state: BandState, context: ConversionContext): string {
  const sectionId = createSection(state, {}, context);
  const dividerId = context.ids.next("divider");
  context.document[dividerId] = {
    id: dividerId,
    type: "divider",
    parentId: sectionId,
    childrenIds: [],
    properties: { color: rule.color, thickness: rule.thickness, paddingTop: 0, paddingBottom: 0 },
  } as never;
  (context.document[sectionId] as { childrenIds: string[] }).childrenIds.push(dividerId);
  return sectionId;
}

/*
  A cell that holds content and draws a line along its top or bottom edge
  keeps that line as a band just above or below its own.
*/
function convertBand(element: Element, inherited: BandState, context: ConversionContext): string[] {
  const sections = convertBandContent(element, inherited, context);
  if (!["td", "th"].includes(element.name.toLowerCase()) || isEmptyCell(element) || sections.length === 0) return sections;
  const top = edgeRule(element, "top", context);
  const bottom = edgeRule(element, "bottom", context);
  return [...(top === null ? [] : [ruleSection(top, inherited, context)]), ...sections, ...(bottom === null ? [] : [ruleSection(bottom, inherited, context)])];
}

function convertBandContent(element: Element, inherited: BandState, context: ConversionContext): string[] {
  const box = ["td", "th"].includes(element.name.toLowerCase()) ? readCellBox(element, context) : readBoxStyle(element, context);
  const isEntering = !inherited.isInsideContent && isContentBox(box, context);
  const state: BandState = isEntering ? { ...inherited, isInsideContent: true, paddingLeft: 0, paddingRight: 0 } : inherited;
  const isInside = state.isInsideContent;
  if (!canWalkThrough(element, box, state, isInside, context)) return [emitBandSection(element, box, state, context)];
  const color = box.surface.backgroundColor as string | undefined;
  const next: BandState = {
    ...state,
    ...(color === undefined ? {} : { fillColor: color, ...(isInside ? {} : { bandColor: color }) }),
    paddingLeft: state.paddingLeft + (box.padding.paddingLeft ?? 0),
    paddingRight: state.paddingRight + (box.padding.paddingRight ?? 0),
  };
  const sections: string[] = [];
  if (element.name.toLowerCase() === "table") {
    for (const lifted of liftedTables(element)) sections.push(...convertBand(lifted, next, context));
    for (const row of tableRows(element)) {
      const rowColor = readBoxStyle(row, context).surface.backgroundColor as string | undefined;
      const rowState: BandState = rowColor === undefined ? next : { ...next, fillColor: rowColor, ...(isInside ? {} : { bandColor: rowColor }) };
      const cells = cellsOf(row);
      if (cells.length === 1) {
        sections.push(...convertBand(cells[0]!, rowState, context));
      } else if (cells.length > 1) {
        /*
          A line every cell draws on the same edge runs across the row.
        */
        const [top, bottom] = (["top", "bottom"] as const).map((side) => {
          const rules = cells.map((cell) => edgeRule(cell, side, context));
          return rules.every((rule) => isSameRule(rule, rules[0]!)) ? rules[0]! : null;
        });
        if (top !== null) sections.push(ruleSection(top, rowState, context));
        const sectionId = createSection(rowState, {}, context);
        convertRowInto(row, sectionId, 0, availableWidth(rowState, context), { placement: { isShrink: false, align: "left" }, gap: readCellSpacing(element, context) }, context);
        sections.push(sectionId);
        if (bottom !== null) sections.push(ruleSection(bottom, rowState, context));
      }
    }
  } else {
    for (const child of element.children) {
      if (isBandContainer(child)) sections.push(...convertBand(child, next, context));
    }
  }
  /*
    The box's top inset goes above its first band and its bottom inset
    below its last.
  */
  const first = sections[0] === undefined ? undefined : (context.document[sections[0]] as { properties: Record<string, unknown> });
  const last = sections.at(-1) === undefined ? undefined : (context.document[sections.at(-1)!] as { properties: Record<string, unknown> });
  if (first !== undefined && (box.padding.paddingTop ?? 0) > 0) first.properties.paddingTop = Number(first.properties.paddingTop ?? 0) + box.padding.paddingTop!;
  if (last !== undefined && (box.padding.paddingBottom ?? 0) > 0) last.properties.paddingBottom = Number(last.properties.paddingBottom ?? 0) + box.padding.paddingBottom!;
  return sections;
}

/*
  One band from a table or cell that cannot be walked through. A cell's
  fill, image and padding go on the section when a section can draw them;
  anything else (a border, corners, a gradient, an inset fill) is a box
  inside the section.
*/
function emitBandSection(element: Element, box: BoxStyle, state: BandState, context: ConversionContext): string {
  const available = availableWidth(state, context);
  const isTable = element.name.toLowerCase() === "table";
  const surface = box.surface;
  const isDrawnOnSection =
    !["backgroundGradient", "borderSize", "shadow"].some((key) => surface[key] !== undefined) &&
    (surface.borderRadius === undefined || surface.backgroundColor === undefined) &&
    (surface.backgroundColor === undefined || !state.isInsideContent || state.paddingLeft + state.paddingRight === 0 || isSameColor(surface.backgroundColor as string, state.fillColor)) &&
    (box.width === undefined || isContentBox(box, context) || ("percent" in box.width && box.width.percent >= 100) || ("px" in box.width && box.width.px >= available - 1)) &&
    /*
      A set height is kept on a column; a section has none.
    */
    (box.minHeight === undefined || isTable || isEmptyCell(element));
  if (isDrawnOnSection) {
    const color = surface.backgroundColor as string | undefined;
    const imageProperties = Object.fromEntries(Object.entries(surface).filter(([key]) => key.startsWith("backgroundImage") || ["backgroundSize", "backgroundPosition", "backgroundRepeat"].includes(key)));
    const padding = isTable ? {} : box.padding;
    const sectionId = createSection(
      { ...state, ...(color === undefined ? {} : { fillColor: color, ...(state.isInsideContent ? {} : { bandColor: color }) }) },
      {
        ...imageProperties,
        ...((padding.paddingTop ?? 0) > 0 ? { paddingTop: padding.paddingTop } : {}),
        ...((padding.paddingBottom ?? 0) > 0 ? { paddingBottom: padding.paddingBottom } : {}),
        ...(state.paddingLeft + (padding.paddingLeft ?? 0) > 0 ? { paddingLeft: state.paddingLeft + (padding.paddingLeft ?? 0) } : {}),
        ...(state.paddingRight + (padding.paddingRight ?? 0) > 0 ? { paddingRight: state.paddingRight + (padding.paddingRight ?? 0) } : {}),
      },
      context,
    );
    if (isTable) {
      /*
        The section draws the table's fill and image; its rows draw the rest.
      */
      context.sectionDrawn.add(element);
      convertTableInto(element, sectionId, 0, available, context);
    } else {
      convertCellContent(element, sectionId, 0, Math.max(1, available - sidePadding(box.padding)), context);
    }
    return sectionId;
  }
  if (isTable) {
    const sectionId = createSection(state, {}, context);
    convertTableInto(element, sectionId, 0, available, context);
    return sectionId;
  }
  const sectionId = createSection(state, {}, context);
  const declared = box.width === undefined ? undefined : "px" in box.width ? box.width.px : Math.round((available * box.width.percent) / 100);
  const isNarrow = declared !== undefined && declared < available - 1;
  const columnId = boxedColumn(sectionId, 0, box, isNarrow ? { width: declared, align: tableAlign(element) } : {}, context, element)!;
  convertCellContent(element, columnId, 1, Math.max(1, (isNarrow ? declared! : available) - sidePadding(box.padding) - borderWidth(surface)), context);
  return sectionId;
}

function fixedWidthOf(element: Element, context: ConversionContext): number | undefined {
  const styles = readComputedStyles(element, context, SAFE_CSS_PROPERTIES);
  for (const raw of [styles.width, element.attribs.width, styles["max-width"]]) {
    const pixels = pixelValue(raw);
    if (pixels !== undefined) return pixels;
  }
  return undefined;
}

function firstFixedWidth(nodes: ChildNode[], context: ConversionContext, isWithin: (element: Element) => boolean): Element | null {
  for (const node of nodes) {
    if (node.type !== "tag") continue;
    const name = node.name.toLowerCase();
    if (name === "head") continue;
    if (["table", "div", "td", "th", "center"].includes(name)) {
      const width = fixedWidthOf(node, context);
      if (width !== undefined && isWithin(node) && hasVisibleContent(node)) return node;
    }
    const nested = firstFixedWidth(node.children, context, isWithin);
    if (nested !== null) return nested;
  }
  return null;
}

/*
  The email's content width: the outermost element that declares a fixed
  width (or max-width) a content area can have. A box drawn in the page's
  own color only centers what it holds, so when a narrower fixed-width box
  sits inside one and holds all of its content, that box is the content.
  Null when no element declares
  a width.
*/
function measureContentWidth(nodes: ChildNode[], pageColor: string | undefined, context: ConversionContext): number | null {
  function isContentSized(element: Element) {
    const width = fixedWidthOf(element, context)!;
    return width >= 280 && width <= 900;
  }
  let container = firstFixedWidth(nodes, context, isContentSized);
  if (container === null) return null;
  for (;;) {
    const width = fixedWidthOf(container, context)!;
    function isPageColored(element: Element) {
      const color = readBoxStyle(element, context).surface.backgroundColor as string | undefined;
      return color === undefined || (pageColor !== undefined && color.toLowerCase() === pageColor.toLowerCase());
    }
    if (!isPageColored(container)) break;
    const inner = firstFixedWidth(container.children, context, (element) => isContentSized(element) && fixedWidthOf(element, context)! < width);
    /*
      The inner box must hold everything the outer one does.
    */
    if (inner === null || textContent(inner.children) !== textContent(container.children) || imageDescendants(inner).length !== imageDescendants(container).length) break;
    let isOnlyPage = true;
    for (let node = parentElement(inner); node !== null && node !== container; node = parentElement(node)) {
      if (!isPageColored(node)) isOnlyPage = false;
    }
    if (!isOnlyPage) break;
    container = inner;
  }
  return Math.round(fixedWidthOf(container, context)!);
}

/*
  Whether a block shows anything: a leaf, or a box with a surface or a set
  height somewhere inside it.
*/
function isVisibleBlock(blockId: string, context: ConversionContext): boolean {
  const block = context.document[blockId] as { type?: string; childrenIds?: string[]; properties?: Record<string, unknown> } | undefined;
  if (block === undefined) return false;
  if (!["section", "row", "column"].includes(block.type ?? "")) return true;
  const properties = block.properties ?? {};
  if (block.type !== "section" && (hasSurface(properties) || typeof properties.minHeight === "number")) return true;
  if (block.type === "section" && typeof properties.backgroundImageUrl === "string") return true;
  return (block.childrenIds ?? []).some((childId) => isVisibleBlock(childId, context));
}

/*
  Drops rows and sections that ended up showing nothing.
*/
function pruneEmptyLayout(context: ConversionContext): void {
  function prune(blockId: string): void {
    const block = context.document[blockId] as { type: string; childrenIds: string[] } | undefined;
    if (block === undefined || !["section", "row", "column"].includes(block.type)) return;
    for (const childId of [...block.childrenIds]) prune(childId);
    if (block.type === "column") return;
    block.childrenIds = block.childrenIds.filter((childId) => {
      const child = context.document[childId] as { type: string } | undefined;
      if (child?.type !== "row" || isVisibleBlock(childId, context)) return true;
      removeSubtree(childId, context);
      return false;
    });
  }
  const root = context.document.root as { childrenIds: string[] };
  for (const sectionId of root.childrenIds) prune(sectionId);
  root.childrenIds = root.childrenIds.filter((sectionId) => {
    if (isVisibleBlock(sectionId, context)) return true;
    removeSubtree(sectionId, context);
    return false;
  });
}

function removeSubtree(blockId: string, context: ConversionContext): void {
  const block = context.document[blockId] as { childrenIds?: string[] } | undefined;
  for (const childId of block?.childrenIds ?? []) removeSubtree(childId, context);
  delete context.document[blockId];
}

/*
  ---------------------------------------------------------------------------
  Columns laid out with CSS instead of tables
  ---------------------------------------------------------------------------
*/

interface ClassRule {
  width?: string;
  isWidthImportant: boolean;
  display?: string;
}

/*
  Width and display set by single-class rules in the stylesheets, read for
  the desktop layout: rules inside a max-width media query (phones) are
  left out; min-width queries (wider screens) are kept.
*/
function readClassRules(nodes: ChildNode[]): Map<string, ClassRule> {
  const rules = new Map<string, ClassRule>();
  const texts: string[] = [];
  (function walk(children: ChildNode[]) {
    for (const node of children) {
      if (node.type === "style") texts.push(cssTextContent(node.children));
      if (node.type === "tag" || node.type === "script" || node.type === "style") walk(node.children);
    }
  })(nodes);
  for (const raw of texts) {
    const css = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@media[^{]*max-width[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/gi, "");
    for (const match of css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
      const declarations = styleDeclarations(match[2]!);
      const width = declarations.width;
      const display = declarations.display?.replace(/!important/i, "").trim().toLowerCase();
      if (width === undefined && display === undefined) continue;
      for (const selector of match[1]!.split(",")) {
        const className = /^\s*(?:[a-z]+)?\.([\w-]+)\s*$/i.exec(selector)?.[1];
        if (className === undefined) continue;
        const existing = rules.get(className) ?? { isWidthImportant: false };
        rules.set(className, {
          ...existing,
          ...(width === undefined ? {} : { width: width.replace(/!important/i, "").trim(), isWidthImportant: /!important/i.test(width) }),
          ...(display === undefined ? {} : { display }),
        });
      }
    }
  }
  return rules;
}

function classRulesOf(element: Element, rules: Map<string, ClassRule>): ClassRule[] {
  return (element.attribs.class ?? "").split(/\s+/).filter(Boolean).flatMap((name) => rules.get(name) ?? []);
}

/*
  The width a CSS column declares: an !important stylesheet width wins
  over the inline style, which wins over a plain stylesheet width.
*/
function columnWidth(element: Element, rules: Map<string, ClassRule>): { percent: number } | { px: number } | null {
  const classRules = classRulesOf(element, rules);
  const inline = styleDeclarations(element.attribs.style ?? "").width;
  const candidates = [
    ...classRules.filter((rule) => rule.isWidthImportant).map((rule) => rule.width),
    inline,
    element.attribs.width,
    ...classRules.map((rule) => rule.width),
  ];
  for (const raw of candidates) {
    if (raw === undefined) continue;
    const percent = /^\s*(\d+(?:\.\d+)?)%\s*$/.exec(raw)?.[1];
    if (percent !== undefined) return { percent: Number(percent) };
    const pixels = pixelValue(raw);
    if (pixels !== undefined && pixels > 0) return { px: pixels };
  }
  for (const child of element.children) {
    if (child.type !== "tag") continue;
    if (["td", "th"].includes(child.name.toLowerCase())) {
      const pixels = pixelValue(child.attribs.width) ?? pixelValue(styleDeclarations(child.attribs.style ?? "").width);
      return pixels === undefined ? null : { px: pixels };
    }
    const nested = columnWidth(child, rules);
    if (nested !== null) return nested;
  }
  return null;
}

/*
  Columns builders lay out as inline-block divs (or floated tables) side
  by side, with the Outlook table only in conditional comments. They sit
  side by side while their widths fit the line, and wrap onto the next
  line when they do not. Each line of two or more is rewritten into the
  table row it stands for; empty gutters are dropped. Divs drawn as a
  table with table-cell children are rewritten the same way.
*/
function wrapCssColumns(nodes: ParsedNode[], rules: Map<string, ClassRule>): void {
  for (const node of nodes) {
    if (node.type !== "tag") continue;
    wrapCssColumns(node.children, rules);
    const significant = node.children.filter(
      (child) => child.type === "tag" || (child.type === "text" && child.data.trim().length > 0),
    );
    function displayOf(element: Element) {
      return (/(?:^|;)\s*display\s*:\s*([a-z-]+)/i.exec(element.attribs.style ?? "")?.[1] ?? classRulesOf(element, rules).find((rule) => rule.display !== undefined)?.display ?? "").toLowerCase();
    }
    const isTableDiv = node.name.toLowerCase() === "div" && displayOf(node) === "table";
    function isColumn(child: ParsedNode): child is Element {
      return child.type === "tag" &&
      ((child.name.toLowerCase() === "div" && (displayOf(child) === "inline-block" || (isTableDiv && displayOf(child) === "table-cell"))) ||
        (child.name.toLowerCase() === "table" &&
          (/(?:^|;)\s*float\s*:\s*(?:left|right)/i.test(child.attribs.style ?? "") || /^(?:left|right)$/i.test(child.attribs.align ?? ""))));
    }
    if (significant.filter(isColumn).length < 2) continue;
    /*
      A run of columns side by side, rewritten into the rows its lines
      stand for. Columns are grouped in runs of neighbors, so a <br> or a
      block before or after the floats (a common clearing pattern) no
      longer stops the pair from being read as columns.
    */
    function rewriteRun(run: Element[]): ParsedNode[] {
      const columns = run.filter((column) => hasVisibleContent(column));
      const widths = columns.map((column) => columnWidth(column, rules));
      const lines: Element[][] = [];
      let lineTotal = 0;
      columns.forEach((column, index) => {
        const width = widths[index];
        const percent = width !== null && "percent" in width ? width.percent : 0;
        if (lines.length === 0 || (percent > 0 && lineTotal + percent > 100.5)) {
          lines.push([]);
          lineTotal = 0;
        }
        lines.at(-1)!.push(column);
        lineTotal += percent;
      });
      const nextChildren: ParsedNode[] = [];
      for (const line of lines) {
        if (line.length < 2) {
          nextChildren.push(...line);
          continue;
        }
        const lineWidths = line.map((column) => widths[columns.indexOf(column)]);
        const values = lineWidths.map((width) => (width === null ? 0 : "percent" in width ? width.percent : width.px));
        const isSameUnit = lineWidths.every((width) => width !== null && "percent" in width) || lineWidths.every((width) => width !== null && "px" in width);
        const total = isSameUnit ? values.reduce((sum, value) => sum + value, 0) : 0;
        const table = { type: "tag", name: "table", attribs: { width: "100%", role: "presentation" }, children: [] as ParsedNode[], parent: node } as unknown as Element;
        const row = { type: "tag", name: "tr", attribs: {}, children: [] as ParsedNode[], parent: table } as unknown as Element;
        table.children.push(row);
        line.forEach((column, index) => {
          const width = total > 0 ? `${Math.round((values[index]! / total) * 1000) / 10}%` : `${Math.round(1000 / line.length) / 10}%`;
          const floated = /float\s*:\s*right/i.test(column.attribs.style ?? "") || /^right$/i.test(column.attribs.align ?? "") ? "right" : undefined;
          const valign = (/(?:^|;)\s*vertical-align\s*:\s*(top|middle|bottom)/i.exec(column.attribs.style ?? "")?.[1] ?? "top").toLowerCase();
          const cell = { type: "tag", name: "td", attribs: { width, valign, ...(floated === undefined ? {} : { align: floated }) }, children: [column], parent: row } as unknown as Element;
          (column as Element & { parent?: unknown }).parent = cell;
          /*
            The cell now carries the column's share of the line, so a
            percentage width or a float on the column itself would apply a
            second time inside it.
          */
          if (/%\s*$/.test(column.attribs.width ?? "")) column.attribs.width = "100%";
          if (column.attribs.style !== undefined) {
            column.attribs.style = column.attribs.style
              .replace(/(^|;)\s*width\s*:\s*[\d.]+%\s*(?:!important)?/gi, "$1width:100%")
              .replace(/(^|;)\s*float\s*:\s*(?:left|right)\s*(?:!important)?/gi, "$1");
          }
          if (column.name.toLowerCase() === "table") delete column.attribs.align;
          row.children.push(cell);
        });
        nextChildren.push(table);
      }
      return nextChildren;
    }
    const rewritten: ParsedNode[] = [];
    let run: Element[] = [];
    function flush(): void {
      rewritten.push(...(run.length >= 2 ? rewriteRun(run) : run));
      run = [];
    }
    for (const child of node.children) {
      if (isColumn(child)) {
        run.push(child);
      } else if (run.length > 0 && (child.type === "comment" || (child.type === "text" && child.data.trim().length === 0))) {
        continue;
      } else {
        flush();
        rewritten.push(child);
      }
    }
    flush();
    node.children = rewritten;
  }
}

function serializeNode(node: ChildNode, context: ConversionContext): string {
  if (node.type === "text") return escapeHtml(node.data);
  if (node.type === "script" || node.type === "style") {
    context.report.unsupportedFeatures.add(node.type);
    warn(context.report, "active-content-removed", `<${node.type}> was removed from the import.`);
    return "";
  }
  if (node.type !== "tag") return "";
  const name = node.name.toLowerCase();
  if (ACTIVE_TAGS.has(name)) {
    context.report.unsupportedFeatures.add(name);
    return "";
  }
  const children = node.children.map((child) => serializeNode(child, context)).join("");
  if (!SAFE_SOURCE_TAGS.has(name)) return children;
  const attributes: string[] = [];
  if (name === "a") {
    const href = safeUrl(node.attribs.href, context);
    if (href !== null) attributes.push(`href="${escapeAttribute(href)}"`);
  }
  if (name === "img") {
    const width = safeDimension(node.attribs.width);
    const height = safeDimension(node.attribs.height);
    if ((width !== undefined && width <= 2) || (height !== undefined && height <= 2)) return "";
    const src = safeUrl(node.attribs.src, context);
    if (src === null) return "";
    attributes.push(`src="${escapeAttribute(src)}"`);
    attributes.push(`alt="${escapeAttribute(node.attribs.alt ?? "")}"`);
  }
  if (node.attribs.style !== undefined) {
    const styleParts = sanitizeStyle(node.attribs.style, SAFE_STYLE_PROPERTIES)
      .split(";")
      .filter(Boolean);
    const declarations = styleDeclarations(node.attribs.style);
    const backgroundImageUrl = safeBackgroundUrl(
      declarations["background-image"] ?? declarations.background,
      context,
      declarations["background-image"] !== undefined || declarations.background !== undefined,
    );
    if (backgroundImageUrl !== null) styleParts.push(`background-image:url(${backgroundImageUrl})`);
    const backgroundSize = safeBackgroundSize(declarations["background-size"]);
    const backgroundPosition = safeBackgroundPosition(declarations["background-position"]);
    const backgroundRepeat = safeBackgroundRepeat(declarations["background-repeat"]);
    if (backgroundSize !== undefined) styleParts.push(`background-size:${backgroundSize}`);
    if (backgroundPosition !== undefined) styleParts.push(`background-position:${backgroundPosition}`);
    if (backgroundRepeat !== undefined) styleParts.push(`background-repeat:${backgroundRepeat}`);
    if (styleParts.length > 0) attributes.push(`style="${escapeAttribute(styleParts.join(";"))}"`);
  }
  if (node.attribs.background !== undefined) {
    const backgroundImageUrl = safeBackgroundUrl(node.attribs.background, context);
    if (backgroundImageUrl !== null) attributes.push(`background="${escapeAttribute(backgroundImageUrl)}"`);
  }
  if (node.attribs.width !== undefined && safeDimension(node.attribs.width) !== undefined) attributes.push(`width="${safeDimension(node.attribs.width)}"`);
  if (name === "br" || name === "hr" || name === "img") return `<${name}${attributes.length > 0 ? ` ${attributes.join(" ")}` : ""}>`;
  return `<${name}${attributes.length > 0 ? ` ${attributes.join(" ")}` : ""}>${children}</${name}>`;
}

const EMAIL_SAFE_FONTS = new Set([
  "arial", "helvetica", "helvetica neue", "verdana", "tahoma", "trebuchet ms", "georgia", "times", "times new roman",
  "courier", "courier new", "garamond", "palatino", "lucida grande", "segoe ui", "system-ui", "-apple-system",
  "blinkmacsystemfont", "roboto", "sans-serif", "serif", "monospace", "inherit", "swiss",
]);

/*
  Brand web fonts the source loads: @font-face rules in its stylesheets
  and font stylesheets it links (Google Fonts). Kept on the document when
  a font-family stack in the email names them, so they render where web
  fonts work; the stacks keep their email-safe fallbacks for the rest.
  Brand fonts named first in a stack with no loadable source are reported.
*/
function firstFamily(stack: string): string | null {
  const first = stack.replace(/!important/gi, "").split(",")[0]!.trim().replace(/^['"]|['"]$/g, "").trim();
  return first.length === 0 || /^(?:inherit|initial|unset|revert)$/i.test(first) ? null : first;
}

function addWebFonts(nodes: ChildNode[], context: ConversionContext): void {
  const usedFamilies = new Map<string, string>();
  const styleTexts: string[] = [];
  const links: string[] = [];
  (function walk(children: ChildNode[]) {
    for (const node of children) {
      if (node.type === "style") {
        styleTexts.push(node.children.map((child) => (child.type === "text" ? child.data : "")).join(""));
        continue;
      }
      if (node.type !== "tag") continue;
      if (node.name.toLowerCase() === "link" && /\bstylesheet\b/i.test(node.attribs.rel ?? "") && node.attribs.href !== undefined) links.push(node.attribs.href);
      const stack = /(?:^|;)\s*font-family\s*:\s*([^;]+)/i.exec(node.attribs.style ?? "")?.[1];
      if (stack !== undefined) {
        const first = firstFamily(stack);
        if (first !== null) usedFamilies.set(first.toLowerCase(), first);
      }
      walk(node.children);
    }
  })(nodes);
  for (const css of styleTexts) {
    for (const match of css.matchAll(/font-family\s*:\s*([^;}]+)/gi)) {
      const first = firstFamily(match[1]!);
      if (first !== null && !/@font-face/i.test(css.slice(Math.max(0, match.index! - 200), match.index!).split("}").pop() ?? "")) {
        usedFamilies.set(first.toLowerCase(), usedFamilies.get(first.toLowerCase()) ?? first);
      }
    }
  }
  const fonts: { family: string; url: string; weight?: string; style?: "normal" | "italic" }[] = [];
  const isUsed = (family: string) => usedFamilies.has(family.toLowerCase());
  for (const css of styleTexts) {
    for (const face of css.matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
      const body = face[1]!;
      const family = /font-family\s*:\s*['"]?([^;'"]+)['"]?/i.exec(body)?.[1]?.trim();
      const rawUrl = /url\(\s*['"]?([^'")\s]+)['"]?\s*\)/i.exec(body)?.[1];
      if (family === undefined || rawUrl === undefined || !isUsed(family)) continue;
      const url = safeUrl(rawUrl, context);
      if (url === null || !/^https:\/\//.test(url)) continue;
      const weight = /font-weight\s*:\s*(normal|bold|[1-9]00)\b/i.exec(body)?.[1]?.toLowerCase();
      const style = /font-style\s*:\s*(italic|normal)\b/i.exec(body)?.[1]?.toLowerCase() as "normal" | "italic" | undefined;
      fonts.push({ family, url, ...(weight === undefined ? {} : { weight }), ...(style === undefined ? {} : { style }) });
    }
  }
  for (const href of links) {
    const url = safeUrl(href, context);
    if (url === null || !/^https:\/\//.test(url)) continue;
    const parsed = new URL(url);
    if (parsed.hostname !== "fonts.googleapis.com") continue;
    const families = parsed.searchParams.getAll("family").flatMap((value) => value.split("|")).map((value) => value.split(":")[0]!.replace(/\+/g, " ").trim());
    for (const family of families) {
      if (isUsed(family)) fonts.push({ family, url });
    }
  }
  const unique = fonts.filter((font, index) => fonts.findIndex((other) => other.url === font.url && other.family === font.family) === index).slice(0, 8);
  if (unique.length > 0) {
    (context.document.root as { properties: Record<string, unknown> }).properties.webFonts = unique;
  }
  const loaded = new Set(unique.map((font) => font.family.toLowerCase()));
  const missing = [...usedFamilies.entries()]
    .filter(([key]) => !loaded.has(key) && !EMAIL_SAFE_FONTS.has(key))
    .map(([, family]) => family);
  if (missing.length > 0) {
    warn(
      context.report,
      "web-font-unavailable",
      `No loadable web font was found for ${missing.join(", ")}; those stacks fall back to their email-safe fonts.`,
    );
  }
}

function sourceBody(documentNodes: ChildNode[]): Element | null {
  for (const node of documentNodes) {
    if (node.type !== "tag") continue;
    if (node.name.toLowerCase() === "body") return node;
    const nestedBody = sourceBody(node.children);
    if (nestedBody !== null) return nestedBody;
  }
  return null;
}

function recordActiveNodes(nodes: ChildNode[], report: MutableReport): void {
  for (const node of nodes) {
    const name = elementName(node);
    if (name !== null && ACTIVE_TAGS.has(name)) {
      report.unsupportedFeatures.add(name);
      warn(report, "active-content-removed", `<${name}> was removed from the import.`);
    }
    if (node.type === "tag" || node.type === "script" || node.type === "style") recordActiveNodes(node.children, report);
  }
}

/*
  Content hidden with an inline display:none never shows in a desktop
  inbox: preheader text, and mobile-only copies of the header or buttons
  that a media query reveals on phones. Importing it doubles those rows.
*/
function removeHiddenElements(nodes: ParsedNode[], report: MutableReport): void {
  for (let index = nodes.length - 1; index >= 0; index--) {
    const node = nodes[index]!;
    if (node.type !== "tag" && node.type !== "script" && node.type !== "style") continue;
    if (/(?:^|;)\s*display\s*:\s*none\b/i.test(node.attribs.style ?? "")) {
      nodes.splice(index, 1);
      warn(report, "hidden-content-removed", "Content hidden with display:none (preheader text or a mobile-only copy) was left out.");
      continue;
    }
    removeHiddenElements(node.children, report);
  }
}

interface HidingRule {
  isHidden: boolean;
  isImportant: boolean;
  order: number;
}

/*
  Display set by single-class rules at the top level of the stylesheets.
  Rules inside any @media block are left out: those reveal or hide content
  on phones, or in dark mode, and never apply to the desktop render alone.
*/
function readTopLevelDisplayRules(nodes: ParsedNode[]): Map<string, HidingRule[]> {
  const rules = new Map<string, HidingRule[]>();
  const texts: string[] = [];
  (function walk(children: ParsedNode[]) {
    for (const node of children) {
      if (node.type === "style") texts.push(cssTextContent(node.children as ChildNode[]));
      if (node.type === "tag" || node.type === "script" || node.type === "style") walk(node.children as ParsedNode[]);
    }
  })(nodes);
  let order = 0;
  for (const raw of texts) {
    const css = raw.replace(/\/\*[\s\S]*?\*\//g, "");
    let depth = 0;
    let headerStart = 0;
    let header = "";
    for (let index = 0; index < css.length; index++) {
      const character = css[index];
      if (character === "{") {
        if (depth === 0) header = css.slice(headerStart, index).trim();
        depth += 1;
        if (depth === 1) headerStart = index + 1;
      } else if (character === "}") {
        depth -= 1;
        if (depth < 0) depth = 0;
        if (depth === 0) {
          const body = css.slice(headerStart, index);
          headerStart = index + 1;
          if (header.startsWith("@") || body.includes("{")) continue;
          const display = styleDeclarations(body).display;
          if (display === undefined) continue;
          const rule: HidingRule = {
            isHidden: /^none\b/i.test(display.trim()),
            isImportant: /!important/i.test(display),
            order: order++,
          };
          for (const selector of header.split(",")) {
            const className = /^\s*(?:[a-z]+)?\.([\w-]+)\s*$/i.exec(selector)?.[1];
            if (className === undefined) continue;
            rules.set(className, [...(rules.get(className) ?? []), rule]);
          }
        }
      } else if (character === ";" && depth === 0) {
        headerStart = index + 1;
      }
    }
  }
  return rules;
}

/*
  Content a top-level class rule hides never shows in a desktop inbox:
  mobile-only bands, and copies kept for one client. An inline display
  wins over a rule that is not !important, as in a browser.
*/
function removeStylesheetHiddenElements(nodes: ParsedNode[], rules: Map<string, HidingRule[]>, report: MutableReport): void {
  if (rules.size === 0) return;
  for (let index = nodes.length - 1; index >= 0; index--) {
    const node = nodes[index]!;
    if (node.type !== "tag") continue;
    const classRules = (node.attribs.class ?? "").split(/\s+/).filter(Boolean).flatMap((name) => rules.get(name) ?? []);
    if (classRules.length > 0) {
      const winner = [...classRules].sort((left, right) => Number(left.isImportant) - Number(right.isImportant) || left.order - right.order).at(-1)!;
      const hasInlineDisplay = /(?:^|;)\s*display\s*:/i.test(node.attribs.style ?? "");
      if (winner.isHidden && (winner.isImportant || !hasInlineDisplay)) {
        nodes.splice(index, 1);
        warn(report, "hidden-content-removed", "Content the stylesheet hides on desktop (a mobile-only copy) was left out.");
        continue;
      }
    }
    removeStylesheetHiddenElements(node.children, rules, report);
  }
}

function hasVisibleContent(element: Element): boolean {
  return element.children.some(
    (child) =>
      (child.type === "text" && child.data.replace(/\u00a0/g, " ").trim().length > 0) ||
      (child.type === "tag" && (["img", "a", "hr"].includes(child.name.toLowerCase()) || hasVisibleContent(child))),
  );
}

export function importHtmlEmail({ html, baseUrl }: { html: string; baseUrl?: string }): HtmlEmailImportResult {
  const byteLength = new TextEncoder().encode(html).byteLength;
  if (byteLength > MAX_HTML_IMPORT_BYTES) throw new HtmlEmailImportError("too-large", "That HTML file is larger than 512 KB.");
  if (html.trim().length === 0) throw new HtmlEmailImportError("empty", "Paste an HTML email before importing it.");
  const report: MutableReport = { warnings: [], unsupportedFeatures: new Set() };
  const parsed = parseAsBrowsersDo(html);
  recordActiveNodes(parsed.children, report);
  removeHiddenElements(parsed.children, report);
  removeStylesheetHiddenElements(parsed.children, readTopLevelDisplayRules(parsed.children), report);
  wrapCssColumns(parsed.children, readClassRules(parsed.children));
  const stylesheetRules = parseStylesheetRules(parsed.children, report);
  const context: ConversionContext = {
    document: { root: { id: "root", type: "root", parentId: null, childrenIds: [], properties: { globals: {} } } },
    ids: createIdFactory(),
    report,
    baseUrl: baseUrl ?? null,
    computedStyles: buildComputedStyles(parsed.children, stylesheetRules, report),
    contentWidth: 600,
    columnSources: new Map(),
    sectionDrawn: new WeakSet(),
  };
  const body = sourceBody(parsed.children);
  const nodes = body?.children ?? parsed.children;
  const sourceNodes = parsed.children;
  /*
    The page behind the email is the body's color, white when it sets none
    (as in a browser); content that draws no fill of its own shows it.
  */
  const pageColor = body === null ? undefined : readBoxStyle(body, context).surface.backgroundColor as string | undefined;
  const measuredWidth = measureContentWidth(nodes, pageColor, context);
  context.contentWidth = measuredWidth ?? 600;
  (context.document.root as { properties: { globals: Record<string, unknown> } }).properties.globals = {
    ...(measuredWidth === null ? {} : { contentWidth: measuredWidth }),
    emailBackgroundColor: pageColor ?? "#ffffff",
    contentBackgroundColor: pageColor ?? "#ffffff",
  };
  const rootChildren = (context.document.root as { childrenIds: string[] }).childrenIds;
  const initialState: BandState = { isInsideContent: measuredWidth === null, paddingLeft: 0, paddingRight: 0 };
  for (const node of nodes) {
    if (node.type !== "tag") continue;
    const name = node.name.toLowerCase();
    if (ACTIVE_TAGS.has(name)) {
      report.unsupportedFeatures.add(name);
      warn(report, "active-content-removed", `<${name}> was removed from the import.`);
      continue;
    }
    if (isBandContainer(node)) {
      rootChildren.push(...convertBand(node, initialState, context));
      continue;
    }
    const sectionId = createSection(initialState, {}, context);
    convertContent([node], sectionId, 0, availableWidth(initialState, context), context);
    rootChildren.push(sectionId);
  }
  pruneEmptyLayout(context);
  for (const node of parsed.children) {
    const name = elementName(node);
    if (name !== null && !SAFE_SOURCE_TAGS.has(name) && !ACTIVE_TAGS.has(name)) {
      report.unsupportedFeatures.add(name);
      warn(report, "unsupported-feature", `<${name}> was omitted from the sanitized source.`);
    }
  }
  pinUnsetSpacing(context);
  addWebFonts(sourceNodes, context);
  const parsedDocument = emailDocumentSchema.safeParse(context.document);
  if (!parsedDocument.success || !checkDocumentIntegrity(context.document).isValid) {
    throw new HtmlEmailImportError("invalid-document", "The HTML could not be converted into a valid editable email.");
  }
  const sanitizedHtml = sourceNodes.map((node) => serializeNode(node, context)).join("");
  return {
    document: context.document,
    sanitizedHtml,
    report: {
      importerVersion: "1",
      warnings: report.warnings,
      unsupportedFeatures: [...report.unsupportedFeatures],
      blockCount: Object.keys(context.document).length,
    },
  };
}

/*
  Public preview API name. Keep importHtmlEmail as the compatibility name for
  the Phase 1 parser callers while the product surface describes this step as
  parsing an HTML email import.
*/
export function parseHtmlEmailImport({ html, baseUrl }: { html: string; baseUrl?: string }): HtmlEmailImportResult {
  return importHtmlEmail({ html, baseUrl });
}

/* eslint-enable max-params */
