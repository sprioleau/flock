import { parseDocument } from "htmlparser2";
import type { EmailDocument } from "@flock/email-sdk";
import { checkDocumentIntegrity, emailDocumentSchema } from "@flock/email-sdk";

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

const SAFE_CSS_PROPERTIES = new Set([
  ...SAFE_STYLE_PROPERTIES,
  "background",
  "background-image",
  "background-position",
  "background-repeat",
  "background-size",
]);

const INHERITED_CSS_PROPERTIES = new Set([
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "text-align",
  "text-transform",
]);

const MAX_STYLESHEET_RULES = 256;
const MAX_STYLESHEET_DECLARATIONS = 2048;
const UNREPRESENTED_CSS_PROPERTIES = new Set([
  "line-height",
  "margin",
  "margin-bottom",
  "margin-left",
  "margin-right",
  "margin-top",
  "text-transform",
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
    The order each leaf was met in the source, so a table that holds both
    its own content and nested tables can be put back in reading order.
  */
  leafOrder: Map<string, number>;
  /*
    The column each nested table was found in, so splitting that column
    around it can tell which of the cell's insets the table took along.
  */
  nestedHostColumn: Map<string, string>;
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
  if (property === "line-height") return /^(?:\d+(?:\.\d+)?|\d+(?:\.\d+)?px)$/i.test(normalized) ? normalized : undefined;
  if (property === "text-transform") return /^(none|uppercase|lowercase|capitalize)$/i.test(normalized) ? normalized.toLowerCase() : undefined;
  if (property === "text-align") return /^(left|center|right)$/i.test(normalized) ? normalized.toLowerCase() : undefined;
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
  if (property === "background" || property === "background-image") {
    if (/gradient\s*\(|,|url\s*\([^)]*url\s*\(/i.test(normalized)) return undefined;
    return normalized;
  }
  return undefined;
}

function sanitizedCssDeclarations(rawStyle: string, report: MutableReport): StyleMap {
  const declarations: StyleMap = {};
  for (const [property, value] of Object.entries(styleDeclarations(rawStyle))) {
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

function selectorSpecificity(selector: string): number | null {
  if (!/^(?:[a-z][a-z\d_-]*)?(?:#[a-z\d_-]+)?(?:\.[a-z\d_-]+)*$/i.test(selector)) return null;
  return (selector.match(/#/g)?.length ?? 0) * 100 + (selector.match(/\./g)?.length ?? 0) * 10 + (/^[a-z]/i.test(selector) ? 1 : 0);
}

function selectorMatches(selector: string, element: Element): boolean {
  const tagMatch = /^([a-z][a-z\d_-]*)/i.exec(selector);
  if (tagMatch !== null && tagMatch[1].toLowerCase() !== element.name.toLowerCase()) return false;
  const idMatch = /#([a-z\d_-]+)/i.exec(selector);
  if (idMatch !== null && idMatch[1] !== (element.attribs.id ?? "")) return false;
  const expectedClasses = [...selector.matchAll(/\.([a-z\d_-]+)/gi)].map((match) => match[1]);
  const classes = new Set((element.attribs.class ?? "").split(/\s+/).filter(Boolean));
  return expectedClasses.every((className) => classes.has(className));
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
            const specificity = selectorSpecificity(selector);
            if (specificity === null) {
              report.unsupportedFeatures.add("stylesheet");
              warn(report, "unsupported-feature", `The stylesheet selector ${selector} was omitted.`);
              continue;
            }
            rules.push({ selector, declarations, specificity, order });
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
  const normalized = value.trim();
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
  function visit(children: ChildNode[], inherited: StyleMap): void {
    for (const node of children) {
      if (node.type !== "tag") continue;
      const matchedRules = rules
        .filter((rule) => selectorMatches(rule.selector, node))
        .sort((left, right) => left.specificity - right.specificity || left.order - right.order);
      const declarations: StyleMap = { ...inherited };
      for (const rule of matchedRules) Object.assign(declarations, rule.declarations);
      const inlineDeclarations = safeInlineDeclarations(node.attribs.style ?? "", report);
      Object.assign(declarations, inlineDeclarations);
      const computed = { ...declarations, ...expandSpacing(declarations, "padding") };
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
  const backgroundSize = safeBackgroundSize(declarations["background-size"]);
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
  return safeColor(styles["background-color"] ?? element.attribs.bgcolor);
}

function readStyles(element: Element, allowedProperties = SAFE_STYLE_PROPERTIES): StyleMap {
  const rawStyle = element.attribs.style ?? "";
  const sanitized = sanitizeStyle(rawStyle, allowedProperties);
  return Object.fromEntries(
    sanitized
      .split(";")
      .filter(Boolean)
      .map((declaration) => {
        const separator = declaration.indexOf(":");
        return [declaration.slice(0, separator), declaration.slice(separator + 1)];
      }),
  );
}

function readComputedStyles(element: Element, context: ConversionContext, allowedProperties = SAFE_STYLE_PROPERTIES): StyleMap {
  const styles = context.computedStyles.get(element) ?? {};
  return Object.fromEntries(Object.entries(styles).filter(([property]) => allowedProperties.has(property)));
}

/*
  A button's corner radius, from the link itself or the cell that draws the
  button around it (bulletproof buttons put it on the td). Kept so a pill
  CTA stays a pill, which is part of what makes a brand's emails its own.
*/
function readButtonRadius(element: Element): { borderRadius?: number } {
  /*
    The parser links every node to its parent at runtime; ParsedElement
    only declares what the rest of the importer walks.
  */
  const parent = (element as Element & { parent?: { type?: string } | null }).parent;
  const candidates = [element, parent?.type === "tag" ? (parent as Element) : null];
  for (const candidate of candidates) {
    if (candidate === null) continue;
    const raw = styleDeclarations(candidate.attribs.style ?? "")["border-radius"];
    if (raw === undefined) continue;
    const value = Number.parseFloat(raw);
    if (Number.isFinite(value) && value >= 0) {
      return { borderRadius: Math.min(999, Math.round(value)) };
    }
  }
  return {};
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
  align attribute places the table, not its text, so it is skipped.
*/
function readInheritedAlign(element: Element, context: ConversionContext): "left" | "center" | "right" | undefined {
  let node: Element | null = element;
  for (let depth = 0; node !== null && depth < 8; depth++) {
    const parent: { type?: string } | null | undefined = (node as Element & { parent?: { type?: string } | null }).parent;
    const parentElement: Element | null = parent?.type === "tag" ? (parent as Element) : null;
    /*
      Computed styles carry inherited values; only a text-align set on this
      node itself (it differs from the parent's) or its align attribute
      speaks for it.
    */
    const computed = readComputedStyles(node, context, SAFE_CSS_PROPERTIES)["text-align"];
    const inherited = parentElement === null ? undefined : readComputedStyles(parentElement, context, SAFE_CSS_PROPERTIES)["text-align"];
    const declared = computed !== inherited ? computed : undefined;
    const attribute = node.name.toLowerCase() === "table" ? undefined : node.attribs.align;
    const value = (declared ?? attribute ?? "").toLowerCase();
    if (value === "left" || value === "center" || value === "right") return value;
    node = parentElement;
  }
  return undefined;
}

/*
  An outlined button draws its border on the link or on the span builders
  wrap around it. Read from the inline style, where builders put it.
*/
function readButtonBorder(element: Element, shouldReadWrapper = true): { borderSize?: number; borderColor?: string } {
  const parent = (element as Element & { parent?: { type?: string } | null }).parent;
  const candidates = [element, shouldReadWrapper && parent?.type === "tag" ? (parent as Element) : null];
  for (const node of candidates) {
    if (node === null) continue;
    const declarations = new Map(
      (node.attribs.style ?? "")
        .split(";")
        .map((declaration) => declaration.split(":"))
        .filter((pair) => pair.length >= 2)
        .map(([property, ...value]) => [property!.trim().toLowerCase(), value.join(":").trim().toLowerCase()] as const),
    );
    const shorthand = declarations.get("border")?.match(/^(\d+(?:\.\d+)?)px\s+(?:solid\s+)?(#[0-9a-f]{3,8})$/);
    const size = shorthand?.[1] ?? declarations.get("border-width")?.match(/^(\d+(?:\.\d+)?)px$/)?.[1];
    const color = shorthand?.[2] ?? declarations.get("border-color")?.match(/^#[0-9a-f]{3,8}$/)?.[0];
    const isSolid = (declarations.get("border-style") ?? "solid") === "solid";
    const width = size === undefined ? 0 : Number(size);
    if (width > 0 && color !== undefined && isSolid) return { borderSize: width, borderColor: color };
  }
  return {};
}

/*
  Corner radius and solid outline written on a table or cell, as builders
  draw cards. Read from the inline style.
*/
/*
  A column drawn as a card (rounded or outlined). Its content stays inside
  it rather than breaking out into sections of its own.
*/
function isCardColumn(columnId: string, context: ConversionContext): boolean {
  const properties = (context.document[columnId] as { properties: Record<string, unknown> } | undefined)?.properties ?? {};
  return (typeof properties.borderRadius === "number" && properties.borderRadius > 0) || (typeof properties.borderSize === "number" && properties.borderSize > 0);
}

/*
  Builders wrap a 600px email in a wider page (700px with 50px side
  padding). Flock's canvas is the email itself, so side padding that only
  centers the email in the wider page is taken off.
*/
function withinContentWidth(spacing: Record<string, number>, cell: Element): Record<string, number> {
  let node: Element | null = cell;
  let wrapperWidth = 0;
  for (let depth = 0; node !== null && depth < 6; depth++) {
    const style = node.attribs.style ?? "";
    const declared = /(?:^|;)\s*(?:max-)?width\s*:\s*(\d+)px/i.exec(style)?.[1] ?? /^(\d+)$/.exec((node.attribs.width ?? "").trim())?.[1];
    if (declared !== undefined) {
      wrapperWidth = Number(declared);
      break;
    }
    const parent: { type?: string } | null | undefined = (node as Element & { parent?: { type?: string } | null }).parent;
    node = parent?.type === "tag" ? (parent as Element) : null;
  }
  const excess = wrapperWidth > 600 ? (wrapperWidth - 600) / 2 : 0;
  if (excess === 0) return spacing;
  return {
    ...spacing,
    ...(spacing.paddingLeft === undefined ? {} : { paddingLeft: Math.max(0, spacing.paddingLeft - excess) }),
    ...(spacing.paddingRight === undefined ? {} : { paddingRight: Math.max(0, spacing.paddingRight - excess) }),
  };
}

function readCardStyle(node: Element): { borderRadius?: number; borderSize?: number; borderColor?: string } {
  const style = (node.attribs.style ?? "").toLowerCase();
  const radius = /(?:^|;)\s*border-radius\s*:\s*(\d+(?:\.\d+)?)px/.exec(style)?.[1];
  const border = readButtonBorder(node, false);
  return {
    ...(radius === undefined || Number(radius) === 0 ? {} : { borderRadius: Math.min(999, Math.round(Number(radius))) }),
    ...(border.borderSize === undefined ? {} : { borderSize: Math.min(20, Math.round(border.borderSize)), borderColor: border.borderColor }),
  };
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

/*
  An image keeps a left or right placement its cell gives it (a pair of
  app badges meeting in the middle); centered is the renderer's default.
*/
function imageAlign(element: Element, context: ConversionContext): { align?: "left" | "right" } {
  const align = readInheritedAlign(element, context) ?? (isInSideBySideCell(element) ? "left" : undefined);
  return align === "left" || align === "right" ? { align } : {};
}

/*
  An image in a cell beside other cells, with nothing aligning it, sits at
  the cell's left edge in HTML (an icon beside its copy). The renderer
  centers an unaligned image, so that placement has to be said.
*/
function isInSideBySideCell(element: Element): boolean {
  let node: Element | null = element;
  for (let depth = 0; node !== null && depth < 4; depth++) {
    const parent: { type?: string } | null | undefined = (node as Element & { parent?: { type?: string } | null }).parent;
    node = parent?.type === "tag" ? (parent as Element) : null;
    if (node === null) return false;
    const name = node.name.toLowerCase();
    if (name === "td" || name === "th") {
      const row = (node as Element & { parent?: Element | null }).parent;
      const cells = (row?.children ?? []).filter((child) => child.type === "tag" && ["td", "th"].includes((child as Element).name.toLowerCase()));
      return cells.length > 1;
    }
  }
  return false;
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
function plainBackgroundColor(background: string | undefined): string | undefined {
  if (background === undefined) return undefined;
  const value = background.trim().toLowerCase();
  return /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|[a-z]+)$/.test(value) && value !== "none" && value !== "transparent" ? value : undefined;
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

function typographyMarks(styles: StyleMap): Record<string, string> {
  return {
    ...(styles.color === undefined ? {} : { color: styles.color }),
    ...(styles["font-family"] === undefined ? {} : { fontFamily: styles["font-family"] }),
    ...(styles["font-size"] === undefined ? {} : { fontSize: styles["font-size"] }),
  };
}

function inlineNodes(nodes: ChildNode[], context: ConversionContext, inheritedMarks: Array<Record<string, unknown>> = []): Array<Record<string, unknown>> {
  const output: Array<Record<string, unknown>> = [];
  for (const node of nodes) {
    if (node.type === "text") {
      const value = node.data.replace(/\s+/g, " ");
      if (value.trim().length > 0) output.push({ type: "text", text: value, ...(inheritedMarks.length > 0 ? { marks: inheritedMarks } : {}) });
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
    let marks = inheritedMarks;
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
    output.push(...inlineNodes(node.children, context, marks));
  }
  return output;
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
  if (content.length === 0) return null;
  const styles = readComputedStyles(element, context, SAFE_CSS_PROPERTIES);
  const paragraph = level === undefined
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
      ...naturalMarginBottom(element),
      ...readBlockSpacing(element, context),
    },
  } as never;
  return blockId;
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
  Builders wrap a button's link in a span or div that draws its border
  ("es-button-border"). When that link is all the wrapper holds and it is
  styled as a button, the wrapper is the button, not a line of text.
*/
function soleButtonLink(element: Element, context: ConversionContext): Element | null {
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
  if (textContent(link.children) !== textContent(element.children)) return null;
  const styles = readComputedStyles(link, context, SAFE_CSS_PROPERTIES);
  const isButton =
    styles["background-color"] !== undefined ||
    plainBackgroundColor(styles.background) !== undefined ||
    /\b(button|cta|primary)\b/i.test(link.attribs.class ?? "");
  return isButton ? link : null;
}

/*
  A bulletproof button paints its fill on the cell around the link too, so
  Outlook shows it. Kept on the column, that fill becomes a full-width bar
  behind a label-sized button: the button already draws it.
*/
function dropButtonCellFill(columnId: string, context: ConversionContext): void {
  const column = context.document[columnId] as { childrenIds: string[]; properties: Record<string, unknown> } | undefined;
  if (column === undefined || typeof column.properties.backgroundColor !== "string" || column.childrenIds.length !== 1) return;
  const child = context.document[column.childrenIds[0]!] as { type: string; properties: Record<string, unknown> } | undefined;
  if (child?.type !== "button" || typeof child.properties.backgroundColor !== "string") return;
  if (sameColor(child.properties.backgroundColor, column.properties.backgroundColor) === false) return;
  column.properties = Object.fromEntries(Object.entries(column.properties).filter(([key]) => key !== "backgroundColor"));
}

/*
  A spacer cell: a fixed height and nothing in it but a non-breaking space,
  the email-safe way to put a gap between modules. As text it would keep
  only a line of type and lose the gap.
*/
function spacerFromCell(cell: Element, parentId: string, context: ConversionContext): string | null {
  const isEmpty = cell.children.every(
    (child) => (child.type === "text" && child.data.replace(/\u00a0/g, " ").trim().length === 0) || child.type === "comment" || (child.type === "tag" && child.name.toLowerCase() === "br"),
  );
  if (!isEmpty) return null;
  const style = (cell.attribs.style ?? "").toLowerCase();
  /*
    An empty cell drawn with one solid border edge is a hairline rule.
  */
  const rule = /(?:^|;)\s*border-(?:top|bottom)\s*:\s*(\d+(?:\.\d+)?)px\s+solid\s+(#[0-9a-f]{3,8}|rgba?\([^)]*\)|[a-z]+)/.exec(style);
  if (rule !== null && Number(rule[1]) > 0 && Number(rule[1]) <= 8) {
    const dividerId = context.ids.next("divider");
    context.document[dividerId] = {
      id: dividerId,
      type: "divider",
      parentId,
      childrenIds: [],
      properties: {
        color: rule[2],
        thickness: Math.round(Number(rule[1])),
        /*
          A rule drawn on the edge of a tall empty cell sits that far from
          what is above or below it; the cell's height is that gap.
        */
        ...ruleGap(cell, style, Math.round(Number(rule[1])), rule[0].includes("border-bottom")),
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
  if (child !== undefined && !["section", "row", "column"].includes(child.type) && !context.leafOrder.has(childId)) {
    context.leafOrder.set(childId, context.leafOrder.size);
  }
}

function addLeaf(element: Element, parentId: string, context: ConversionContext): string | null {
  const name = element.name.toLowerCase();
  if (name === "img") {
    const width = safeDimension(element.attribs.width) ?? safeDimension(readStyles(element).width);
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
        ...imageAlign(element, context),
      },
    } as never;
    return imageId;
  }
  if (name === "hr") {
    const dividerId = context.ids.next("divider");
    context.document[dividerId] = { id: dividerId, type: "divider", parentId, childrenIds: [], properties: {} } as never;
    return dividerId;
  }
  if (name === "a") {
    const linkedImages = imageDescendants(element);
    if (linkedImages.length === 1 && textContent(element.children).length === 0) {
      const linkedImage = linkedImages[0];
      const width = safeDimension(linkedImage.attribs.width) ?? safeDimension(readStyles(linkedImage).width);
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
          ...imageAlign(element, context),
        },
      } as never;
      return imageId;
    }
    const label = textContent(element.children);
    if (label.length === 0) return null;
    const styles = readComputedStyles(element, context, SAFE_CSS_PROPERTIES);
    const backgroundColor = styles["background-color"] ?? plainBackgroundColor(styles.background);
    const isButton = backgroundColor !== undefined || /\b(button|cta|primary)\b/i.test(element.attribs.class ?? "");
    /*
      Templates and archived sends often blank their links to "#". A button
      keeps the placeholder so the person can set the real link; a plain
      link with one falls through to its text.
    */
    const isPlaceholderHref = /^#?$/.test((element.attribs.href ?? "").trim());
    const href = isButton && isPlaceholderHref ? "#" : safeUrl(element.attribs.href, context);
    if (href === null) return null;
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
            ...(backgroundColor === undefined ? {} : { backgroundColor }),
            ...(styles.color === undefined ? {} : { textColor: styles.color }),
            ...(styles["font-family"] === undefined ? {} : { fontFamily: styles["font-family"] }),
            ...readButtonPadding(element, context),
            ...readButtonRadius(element),
            ...readButtonAlign(element, context),
            ...readButtonBorder(element),
            ...(isFullWidthButton(element) ? { isFullWidth: true } : {}),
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
            ...(styles.color === undefined ? {} : { textColor: styles.color }),
            ...(styles["font-family"] === undefined ? {} : { fontFamily: styles["font-family"] }),
            ...(styles["font-size"] === undefined ? {} : { fontSize: Number.parseFloat(styles["font-size"]) }),
            ...(styles["text-align"] === "left" ||
            styles["text-align"] === "center" ||
            styles["text-align"] === "right"
              ? { align: styles["text-align"] }
              : {}),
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
    if (hasStructuralDescendant(element)) return null;
    const wrappedButton = soleButtonLink(element, context);
    if (wrappedButton !== null) return addLeaf(wrappedButton, parentId, context);
    return textBlockFromElement(element, context);
  }
  if (UNSUPPORTED_LAYOUT_TAGS.has(name)) {
    context.report.unsupportedFeatures.add(name);
    warn(context.report, "unsupported-feature", `<${name}> was flattened into supported content.`);
    return null;
  }
  return null;
}

function convertSimpleChildren(
  nodes: ChildNode[],
  parentId: string,
  context: ConversionContext,
  shouldFlattenNestedTables = false,
): void {
  for (const node of nodes) {
    if (node.type !== "tag") continue;
    const name = node.name.toLowerCase();
    if (ACTIVE_TAGS.has(name)) {
      context.report.unsupportedFeatures.add(name);
      warn(context.report, "active-content-removed", `<${name}> was removed from the import.`);
      continue;
    }
    if (name === "table") {
      if (shouldFlattenNestedTables) {
        convertSimpleChildren(node.children, parentId, context, true);
        continue;
      }
      const nestedSectionId = convertTable(node, context, ancestorBackgroundColor(parentId, context), cellPadding(parentId, context));
      if (nestedSectionId !== null) {
        (context.document.root as { childrenIds: string[] }).childrenIds.push(nestedSectionId);
        if (context.document[parentId]?.type === "column") context.nestedHostColumn.set(nestedSectionId, parentId);
      }
      continue;
    }
    if (name === "td" || name === "th") {
      const gapId = spacerFromCell(node, parentId, context);
      if (gapId !== null) {
        appendChild(parentId, gapId, context);
        continue;
      }
    }
    const blockId = addLeaf(node, parentId, context);
    if (blockId !== null) {
      appendChild(parentId, blockId, context);
      continue;
    }
    if (!["img", "hr"].includes(name)) {
      convertSimpleChildren(node.children, parentId, context, shouldFlattenNestedTables);
    }
  }
}

function deleteBlockSubtree(blockId: string, context: ConversionContext): void {
  const block = context.document[blockId] as { childrenIds?: string[] } | undefined;
  for (const childId of block?.childrenIds ?? []) {
    deleteBlockSubtree(childId, context);
  }
  delete context.document[blockId];
}

function hasLeafDescendant(blockId: string, context: ConversionContext): boolean {
  const block = context.document[blockId] as { type?: string; childrenIds?: string[] } | undefined;
  if (block === undefined) return false;
  if (!["section", "row", "column"].includes(block.type ?? "")) return true;
  return (block.childrenIds ?? []).some((childId) => hasLeafDescendant(childId, context));
}

function backgroundPropertiesInSubtree(
  blockId: string,
  context: ConversionContext,
): Record<string, unknown> | null {
  const block = context.document[blockId] as {
    properties?: Record<string, unknown>;
    childrenIds?: string[];
  } | undefined;
  if (block === undefined) return null;
  const properties = block.properties ?? {};
  if (typeof properties.backgroundImageUrl === "string") {
    return {
      backgroundImageUrl: properties.backgroundImageUrl,
      ...(properties.backgroundSize === undefined ? {} : { backgroundSize: properties.backgroundSize }),
      ...(properties.backgroundPosition === undefined ? {} : { backgroundPosition: properties.backgroundPosition }),
      ...(properties.backgroundRepeat === undefined ? {} : { backgroundRepeat: properties.backgroundRepeat }),
      ...(properties.backgroundColor === undefined
        ? properties.innerBackgroundColor === undefined
          ? {}
          : { innerBackgroundColor: properties.innerBackgroundColor }
        : { innerBackgroundColor: properties.backgroundColor }),
    };
  }
  for (const childId of block.childrenIds ?? []) {
    const nested = backgroundPropertiesInSubtree(childId, context);
    if (nested !== null) return nested;
  }
  return null;
}

function hasSideBySideRow(element: Element): boolean {
  for (const child of element.children) {
    if (child.type !== "tag") continue;
    if (child.name.toLowerCase() === "tr") {
      /*
        Empty gutter cells do not make a row side by side.
      */
      const cellCount = child.children.filter(
        (cell) => cell.type === "tag" && ["td", "th"].includes(cell.name.toLowerCase()) && hasVisibleContent(cell),
      ).length;
      if (cellCount > 1) return true;
    }
    if (hasSideBySideRow(child)) return true;
  }
  return false;
}

/*
  The band color a block sits on: its own column's, else its row's, else
  its section's. Nested tables become sections of their own, so without it
  light copy on a dark cell lands on white.
*/
/*
  Compares two CSS colors written as hex in either the short or the long
  form ("#fff" and "#FFFFFF" are the same) or as identical strings.
*/
function sameColor(left: string, right: string): boolean {
  const expand = (color: string) => {
    const value = color.trim().toLowerCase();
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(value);
    return short === null ? value : `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  };
  return expand(left) === expand(right);
}

function isTransparent(color: string | undefined): boolean {
  return color === undefined || color.trim().toLowerCase() === "transparent";
}

/*
  A table narrower than its container by a percentage ("92%", centered) is
  how builders make side gutters that scale on phones. Kept as padding on
  the 600px email so the copy does not run to the edges.
*/
function percentWidthGutters(element: Element): { paddingLeft?: number; paddingRight?: number } {
  const raw = element.attribs.width ?? /(?:^|;)\s*width\s*:\s*([^;]+)/i.exec(element.attribs.style ?? "")?.[1] ?? "";
  const percent = /^\s*(\d+(?:\.\d+)?)%\s*$/.exec(raw)?.[1];
  if (percent === undefined) return fixedWidthGutters(element, raw);
  const value = Number(percent);
  if (!(value >= 50 && value < 100)) return {};
  const gutter = Math.round(((100 - value) / 2) * 6);
  return { paddingLeft: gutter, paddingRight: gutter };
}

/*
  A narrow table of a fixed pixel width, centered, keeps its content to the
  middle of the email (a row of social icons 320px wide, say). Spread over
  the full 600px instead, its cells drift to the edges, so the difference is
  kept as side padding.
*/
function fixedWidthGutters(element: Element, raw: string): { paddingLeft?: number; paddingRight?: number } {
  const pixels = /^\s*(\d+(?:\.\d+)?)(?:px)?\s*$/.exec(raw)?.[1];
  if (pixels === undefined) return {};
  const width = Number(pixels);
  if (!(width >= 100 && width <= 520)) return {};
  const parent = (element as Element & { parent?: { type?: string; attribs?: Record<string, string> } | null }).parent;
  const isCentered =
    (element.attribs.align ?? "").toLowerCase() === "center" ||
    /margin\s*:\s*0\s+auto/i.test(element.attribs.style ?? "") ||
    (parent?.type === "tag" && (parent.attribs?.align ?? "").toLowerCase() === "center");
  if (!isCentered) return {};
  const gutter = Math.round((600 - width) / 2);
  return { paddingLeft: gutter, paddingRight: gutter };
}

/*
  A cell given a fixed height (a header bar 82px tall) centers its content
  in that height. Flock columns size to their content, so the room left
  over becomes even padding above and below.
*/
function cellHeightPadding(cell: Element): { paddingTop?: number; paddingBottom?: number } {
  const style = cell.attribs.style ?? "";
  const height = Number.parseFloat(cell.attribs.height ?? /(?:^|;)\s*height\s*:\s*(\d+(?:\.\d+)?)px/i.exec(style)?.[1] ?? "");
  if (!Number.isFinite(height) || height < 30 || height > 400) return {};
  const valign = (cell.attribs.valign ?? /vertical-align\s*:\s*(\w+)/i.exec(style)?.[1] ?? "middle").toLowerCase();
  if (valign !== "middle") return {};
  const contentHeight = estimateContentHeight(cell);
  if (contentHeight === null || contentHeight >= height) return {};
  const pad = Math.floor((height - contentHeight) / 2);
  return pad < 3 ? {} : { paddingTop: pad, paddingBottom: pad };
}

/*
  Side-by-side cells centered or bottom-aligned against each other (a plan
  name beside its price and button) keep that alignment.
*/
function cellVerticalAlign(cell: Element): { verticalAlign?: "middle" | "bottom" } {
  const value = (cell.attribs.valign ?? /(?:^|;)\s*vertical-align\s*:\s*(\w+)/i.exec(cell.attribs.style ?? "")?.[1] ?? "").toLowerCase();
  return value === "middle" || value === "center" ? { verticalAlign: "middle" } : value === "bottom" ? { verticalAlign: "bottom" } : {};
}

function estimateContentHeight(cell: Element): number | null {
  const images: Element[] = [];
  let text = "";
  let lineHeight = 0;
  function walk(nodes: ParsedNode[]) {
    for (const node of nodes) {
      if (node.type === "text") {
        text += node.data;
      } else if (node.type === "tag") {
        if (node.name.toLowerCase() === "img") images.push(node);
        const style = node.attribs.style ?? "";
        const line = Number.parseFloat(/line-height\s*:\s*(\d+(?:\.\d+)?)px/i.exec(style)?.[1] ?? "");
        const font = Number.parseFloat(/font-size\s*:\s*(\d+(?:\.\d+)?)px/i.exec(style)?.[1] ?? "");
        lineHeight = Math.max(lineHeight, Number.isFinite(line) ? line : Number.isFinite(font) ? Math.round(font * 1.4) : 0);
        walk(node.children);
      }
    }
  }
  walk([cell]);
  const imageHeights = images.map((image) => Number.parseFloat(image.attribs.height ?? /(?:^|;)\s*height\s*:\s*(\d+(?:\.\d+)?)px/i.exec(image.attribs.style ?? "")?.[1] ?? ""));
  if (imageHeights.some((value) => !Number.isFinite(value))) return null;
  const tallestImage = imageHeights.length === 0 ? 0 : Math.max(...imageHeights);
  const hasText = text.replace(/\u00a0/g, " ").trim().length > 0;
  if (!hasText && images.length === 0) return null;
  return Math.max(tallestImage, hasText ? lineHeight || 20 : 0);
}

function ancestorBackgroundColor(blockId: string, context: ConversionContext): string | undefined {
  let id: string | null = blockId;
  while (id !== null && id !== "root") {
    const block = context.document[id] as { parentId: string | null; type: string; properties: Record<string, unknown> } | undefined;
    if (block === undefined) return undefined;
    const color = block.type === "section" ? block.properties.innerBackgroundColor ?? block.properties.backgroundColor : block.properties.backgroundColor;
    if (typeof color === "string" && !isTransparent(color)) return color;
    id = block.parentId;
  }
  return undefined;
}

/*
  The padding of the cell a nested table sits in. The table becomes a
  section of its own and the cell's column is left empty and dropped, so
  the inset the cell gave its content travels with the table.
*/
function cellPadding(blockId: string, context: ConversionContext): Record<string, number> {
  const block = context.document[blockId] as { type: string; childrenIds?: string[]; properties: Record<string, unknown> } | undefined;
  if (block?.type !== "column") return {};
  /*
    Content above the table in the same cell keeps the cell's top inset
    (it stays in the column); the table starts below it.
  */
  const hasContentAbove = (block.childrenIds ?? []).length > 0;
  return Object.fromEntries(
    ["paddingTop", "paddingBottom", "paddingLeft", "paddingRight"].filter((side) => !(hasContentAbove && side === "paddingTop")).flatMap((side) => {
      const value = block.properties[side];
      return typeof value === "number" && value > 0 ? [[side, value]] : [];
    }),
  );
}

function convertTable(
  element: Element,
  context: ConversionContext,
  inheritedBackgroundColor?: string,
  inheritedPadding: Record<string, number> = {},
): string | null {
  const root = context.document.root as { childrenIds: string[] };
  const nestedSectionStart = root.childrenIds.length;
  const sectionId = context.ids.next("section");
  const ownBackgroundColor = readBackgroundColor(element, context);
  /*
    A filled table inset in a band of another color is a card: the band
    stays on the section and the card's fill, corners and outline go on
    its columns.
  */
  const cardStyle = readCardStyle(element);
  const isCard =
    !isTransparent(ownBackgroundColor) &&
    !isTransparent(inheritedBackgroundColor) &&
    ownBackgroundColor!.toLowerCase() !== inheritedBackgroundColor!.toLowerCase() &&
    ((inheritedPadding.paddingLeft ?? 0) > 0 || (inheritedPadding.paddingRight ?? 0) > 0 || Object.keys(cardStyle).length > 0);
  const sectionBackgroundColor = isCard || isTransparent(ownBackgroundColor) ? inheritedBackgroundColor : ownBackgroundColor;
  const cardFill = isCard ? ownBackgroundColor : undefined;
  context.document[sectionId] = {
    id: sectionId,
    type: "section",
    parentId: "root",
    childrenIds: [],
    properties: {
      ...readBackgroundProperties(element, context),
      ...inheritedPadding,
      ...percentWidthGutters(element),
      ...readBlockSpacing(element, context),
      ...(sectionBackgroundColor === undefined ? {} : { innerBackgroundColor: sectionBackgroundColor }),
    },
  } as never;
  /*
    A table placed straight inside a table, with no row or cell around it,
    is malformed; browsers lift it out and show it anyway. Do the same
    instead of losing it.
  */
  for (const child of element.children) {
    if (child.type !== "tag" || child.name.toLowerCase() !== "table") continue;
    const liftedSectionId = convertTable(child, context, sectionBackgroundColor);
    if (liftedSectionId !== null) root.childrenIds.push(liftedSectionId);
  }
  const rows = element.children.filter((child): child is Element => child.type === "tag" && child.name.toLowerCase() === "tr");
  const nestedRows = rows.length > 0 ? rows : element.children.flatMap((child) => child.type === "tag" ? child.children.filter((nested): nested is Element => nested.type === "tag" && nested.name.toLowerCase() === "tr") : []);
  const cellsOf = (rowElement: Element) =>
    rowElement.children.filter((child): child is Element => child.type === "tag" && ["td", "th"].includes(child.name.toLowerCase()));
  /*
    A card drawn as a stack of one-cell rows (icon, heading, copy) is one
    card: its rows are merged into one cell, each row's top and bottom
    inset kept as a spacer and the widest side inset kept on the card.
  */
  const isCardTable = cardFill !== undefined || Object.keys(cardStyle).length > 0;
  let mergedCardSides: number | null = null;
  let rowsToConvert = nestedRows;
  if (isCardTable && nestedRows.length > 1 && nestedRows.every((rowElement) => cellsOf(rowElement).length === 1)) {
    const parts: ParsedNode[] = [];
    let sides = 0;
    for (const rowElement of nestedRows) {
      const cell = cellsOf(rowElement)[0]!;
      const spacing = readBlockSpacing(cell, context);
      sides = Math.max(sides, spacing.paddingLeft ?? 0, spacing.paddingRight ?? 0);
      const gap = (height: number | undefined) =>
        height !== undefined && height > 0 ? [{ type: "tag", name: "td", attribs: { height: String(height) }, children: [], parent: cell } as unknown as ParsedNode] : [];
      parts.push(...gap(spacing.paddingTop), ...cell.children, ...gap(spacing.paddingBottom));
    }
    const mergedRow = { type: "tag", name: "tr", attribs: {}, children: [] as ParsedNode[], parent: element } as unknown as Element;
    const mergedCell = { type: "tag", name: "td", attribs: {}, children: parts, parent: mergedRow } as unknown as Element;
    mergedRow.children.push(mergedCell);
    rowsToConvert = [mergedRow];
    mergedCardSides = sides;
  }
  /*
    A card whose content sits side by side (a plan, its price and a button)
    is drawn on the row: a column can hold no row of its own.
  */
  const isRowCard = isCardTable && rowsToConvert.length === 1 && cellsOf(rowsToConvert[0]!).length > 1;
  for (const rowElement of rowsToConvert) {
    const rowId = context.ids.next("row");
    const rowBackgroundColor = readBackgroundColor(rowElement, context) ?? (isRowCard ? cardFill : undefined);
    context.document[rowId] = {
      id: rowId,
      type: "row",
      parentId: sectionId,
      childrenIds: [],
      properties: {
        ...readBackgroundProperties(rowElement, context),
        ...readBlockSpacing(rowElement, context),
        ...(rowBackgroundColor === undefined ? {} : { backgroundColor: rowBackgroundColor }),
        ...(isRowCard ? cardStyle : {}),
      },
    } as never;
    appendChild(sectionId, rowId, context);
    const cells = rowElement.children.filter((child): child is Element => child.type === "tag" && ["td", "th"].includes(child.name.toLowerCase()));
    const shares = cellWidthShares(cells);
    for (const [cellIndex, cell] of cells.entries()) {
      const columnId = context.ids.next("column");
      const columnBackgroundColor = readBackgroundColor(cell, context);
      const columnBackgroundProperties = readBackgroundProperties(cell, context);
      context.document[columnId] = {
        id: columnId,
        type: "column",
        parentId: rowId,
        childrenIds: [],
        properties: {
          widthPercent: shares[cellIndex]!,
          ...columnBackgroundProperties,
          ...withinContentWidth(readBlockSpacing(cell, context), cell),
          ...cellHeightPadding(cell),
          ...(cells.length > 1 ? cellVerticalAlign(cell) : {}),
          ...(columnBackgroundColor === undefined ? {} : { backgroundColor: columnBackgroundColor }),
          ...(cardFill === undefined || isRowCard ? {} : { backgroundColor: columnBackgroundColor ?? cardFill, ...(cells.length === 1 ? cardStyle : {}) }),
          ...(cardFill === undefined && cells.length === 1 ? readCardStyle(cell) : {}),
          ...(mergedCardSides === null ? {} : { paddingLeft: mergedCardSides, paddingRight: mergedCardSides, paddingTop: 0, paddingBottom: 0 }),
        },
      } as never;
      appendChild(rowId, columnId, context);
      const spacerId = spacerFromCell(cell, columnId, context);
      if (spacerId !== null) {
        appendChild(columnId, spacerId, context);
        continue;
      }
      if (shouldConvertCellAsRichText(cell)) {
        const textBlockId = textBlockFromElement(cell, context);
        if (textBlockId !== null) {
          /*
            The cell's padding is already on its column; kept on the text as
            well, the inset would count twice.
          */
          const columnProperties = (context.document[columnId] as { properties: Record<string, unknown> }).properties;
          const textProperties = (context.document[textBlockId] as { properties: Record<string, unknown> }).properties;
          for (const side of ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"]) {
            if (typeof columnProperties[side] === "number" && columnProperties[side] === textProperties[side]) delete textProperties[side];
          }
          appendChild(columnId, textBlockId, context);
          continue;
        }
      }
      /*
        A cell of a side-by-side row keeps its content in its column. Builders
        (Klaviyo's kl-table among them) wrap each cell's image or text in
        layout tables of their own; turned into sections, those would stack a
        row of icons as one tall section per icon. Only a cell that holds a
        side-by-side layout of its own still gets its nested sections.
      */
      const isSideBySideCell = cells.length > 1 && !hasSideBySideRow(cell);
      convertSimpleChildren(
        cell.children,
        columnId,
        context,
        /*
          A background-image cell is flattened into its column so the image
          stays behind all of it, unless it holds a side-by-side row: a row
          of icons or a nav must keep its columns more than the texture.
        */
        ((typeof columnBackgroundProperties.backgroundImageUrl === "string" || isCardColumn(columnId, context)) && !hasSideBySideRow(cell)) ||
          isSideBySideCell,
      );
      dropButtonCellFill(columnId, context);
    }
  }
  if (!hasLeafDescendant(sectionId, context)) {
    /*
      This table only wrapped others. Its own inset carries over to them:
      the top to the first, the bottom to the last and the sides to all.
    */
    const wrapperPadding = (context.document[sectionId] as { properties: Record<string, unknown> }).properties;
    const nestedIds = root.childrenIds.slice(nestedSectionStart);
    nestedIds.forEach((nestedId, index) => {
      const nested = context.document[nestedId] as { properties: Record<string, unknown> } | undefined;
      if (nested === undefined) return;
      const sides = ["paddingLeft", "paddingRight", ...(index === 0 ? ["paddingTop"] : []), ...(index === nestedIds.length - 1 ? ["paddingBottom"] : [])];
      for (const side of sides) {
        const extra = wrapperPadding[side];
        if (typeof extra !== "number" || extra <= 0) continue;
        const current = nested.properties[side];
        nested.properties = { ...nested.properties, [side]: (typeof current === "number" ? current : 0) + extra };
      }
    });
    const backgroundProperties = backgroundPropertiesInSubtree(sectionId, context);
    const firstNestedSectionId = root.childrenIds[nestedSectionStart];
    if (backgroundProperties !== null && firstNestedSectionId !== undefined) {
      const nestedSection = context.document[firstNestedSectionId] as {
        properties: Record<string, unknown>;
      } | undefined;
      if (nestedSection !== undefined && nestedSection.properties.backgroundImageUrl === undefined) {
        nestedSection.properties = { ...nestedSection.properties, ...backgroundProperties };
      }
    }
    deleteBlockSubtree(sectionId, context);
    return null;
  }
  if (root.childrenIds.length > nestedSectionStart) {
    restoreReadingOrder(sectionId, nestedSectionStart, context);
    return null;
  }
  return sectionId;
}

function firstLeafOrder(blockId: string, context: ConversionContext): number {
  const order = context.leafOrder.get(blockId);
  if (order !== undefined) return order;
  const block = context.document[blockId] as { childrenIds?: string[] } | undefined;
  return Math.min(Infinity, ...(block?.childrenIds ?? []).map((childId) => firstLeafOrder(childId, context)));
}

/*
  A table with content of its own and nested tables: the nested ones became
  sections already, ahead of it. Its content is split around them into
  pieces with its style, and all are put back in the order they read in the
  source. The first piece keeps the top inset and the last the bottom.
*/
function restoreReadingOrder(sectionId: string, nestedSectionStart: number, context: ConversionContext): void {
  const root = context.document.root as { childrenIds: string[] };
  const nestedIds = root.childrenIds.slice(nestedSectionStart);
  const cuts = nestedIds.map((id) => firstLeafOrder(id, context)).filter(Number.isFinite).sort((left, right) => left - right);
  type Container = { id: string; type: string; parentId: string; childrenIds: string[]; properties: Record<string, unknown> };
  const section = context.document[sectionId] as unknown as Container;
  const intervalOf = (order: number) => cuts.filter((cut) => cut <= order).length;
  const pieceIds: string[] = [];
  const intervals = new Set<number>();
  for (const rowId of section.childrenIds) {
    for (const columnId of (context.document[rowId] as unknown as Container).childrenIds) {
      for (const leafId of (context.document[columnId] as unknown as Container).childrenIds) intervals.add(intervalOf(firstLeafOrder(leafId, context)));
    }
  }
  const sortedIntervals = [...intervals].sort((left, right) => left - right);
  for (const [pieceIndex, interval] of sortedIntervals.entries()) {
    const pieceId = context.ids.next("section");
    const { paddingTop, paddingBottom, ...sides } = section.properties;
    context.document[pieceId] = {
      id: pieceId,
      type: "section",
      parentId: "root",
      childrenIds: [],
      properties: {
        ...sides,
        paddingTop: pieceIndex === 0 ? paddingTop ?? 0 : 0,
        paddingBottom: pieceIndex === sortedIntervals.length - 1 ? paddingBottom ?? 0 : 0,
      },
    } as never;
    for (const rowId of section.childrenIds) {
      const row = context.document[rowId] as unknown as Container;
      const columns = row.childrenIds.map((columnId) => context.document[columnId] as unknown as Container);
      const isInPiece = (leafId: string) => intervalOf(firstLeafOrder(leafId, context)) === interval;
      if (!columns.some((column) => column.childrenIds.some(isInPiece))) continue;
      const pieceRowId = context.ids.next("row");
      context.document[pieceRowId] = { id: pieceRowId, type: "row", parentId: pieceId, childrenIds: [], properties: { ...row.properties } } as never;
      appendChild(pieceId, pieceRowId, context);
      for (const column of columns) {
        const pieceColumnId = context.ids.next("column");
        /*
          Corners and an outline belong to the whole card; on pieces split
          around nested content they would draw notches between them.
        */
        const columnProperties = Object.fromEntries(
          Object.entries(column.properties).filter(([key]) => !["borderRadius", "borderSize", "borderColor"].includes(key)),
        );
        /*
          A table nested in this very cell carries the cell's inset on its
          side of the cut, so a piece keeps its top only when no such table
          comes before it and its bottom only when none follows.
        */
        const pieceProperties: Record<string, unknown> = sortedIntervals.length > 1 ? { ...columnProperties } : { ...column.properties };
        const hostedCuts = nestedIds
          .filter((nestedId) => context.nestedHostColumn.get(nestedId) === column.id)
          .map((nestedId) => intervalOf(firstLeafOrder(nestedId, context)));
        if (hostedCuts.some((cutInterval) => cutInterval <= interval)) delete pieceProperties.paddingTop;
        if (hostedCuts.some((cutInterval) => cutInterval > interval)) delete pieceProperties.paddingBottom;
        context.document[pieceColumnId] = {
          id: pieceColumnId,
          type: "column",
          parentId: pieceRowId,
          childrenIds: [],
          properties: pieceProperties,
        } as never;
        appendChild(pieceRowId, pieceColumnId, context);
        for (const leafId of column.childrenIds.filter(isInPiece)) appendChild(pieceColumnId, leafId, context);
      }
    }
    pieceIds.push(pieceId);
  }
  for (const rowId of section.childrenIds) {
    for (const columnId of (context.document[rowId] as unknown as Container).childrenIds) delete context.document[columnId];
    delete context.document[rowId];
  }
  delete context.document[sectionId];
  const ordered = [...nestedIds, ...pieceIds]
    .map((id, index) => ({ id, order: firstLeafOrder(id, context), index }))
    .sort((left, right) => left.order - right.order || left.index - right.index)
    .map((entry) => entry.id);
  root.childrenIds.splice(nestedSectionStart, nestedIds.length, ...ordered);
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

/*
  Builders (MJML and its offshoots) lay columns out as inline-block divs
  side by side inside one cell, with the Outlook table only in conditional
  comments. Rewritten into the table row they stand for so they import as
  columns instead of stacking. Empty gutter divs are dropped and the
  remaining widths renormalized.
*/
function wrapInlineBlockColumns(nodes: ParsedNode[]): void {
  for (const node of nodes) {
    if (node.type !== "tag") continue;
    wrapInlineBlockColumns(node.children);
    const significant = node.children.filter(
      (child) => child.type === "tag" || (child.type === "text" && child.data.trim().length > 0),
    );
    const isColumn = (child: ParsedNode): child is Element =>
      child.type === "tag" &&
      ((child.name.toLowerCase() === "div" &&
        (/(?:^|;)\s*display\s*:\s*inline-block/i.test(child.attribs.style ?? "") || /\b(?:mj|dys)-column-per-\d+/.test(child.attribs.class ?? ""))) ||
        (child.name.toLowerCase() === "table" &&
          (/(?:^|;)\s*float\s*:\s*(?:left|right)/i.test(child.attribs.style ?? "") || /^(?:left|right)$/i.test(child.attribs.align ?? ""))));
    if (significant.length < 2 || !significant.every(isColumn)) continue;
    const columns = (significant as Element[]).filter((column) => hasVisibleContent(column));
    if (columns.length < 2) continue;
    const shares = columns.map((column) => Number(/\b(?:mj|dys)-column-per-(\d+)/.exec(column.attribs.class ?? "")?.[1] ?? pixelWidth(column)));
    const total = shares.every((share) => share > 0) ? shares.reduce((sum, share) => sum + share, 0) : 0;
    const table = { type: "tag", name: "table", attribs: { width: "100%", role: "presentation" }, children: [] as ParsedNode[], parent: node } as unknown as Element;
    const row = { type: "tag", name: "tr", attribs: {}, children: [] as ParsedNode[], parent: table } as unknown as Element;
    table.children.push(row);
    columns.forEach((column, index) => {
      const width = total > 0 ? `${Math.round((shares[index]! / total) * 1000) / 10}%` : `${Math.round(1000 / columns.length) / 10}%`;
      const floated = /float\s*:\s*right/i.test(column.attribs.style ?? "") || /^right$/i.test(column.attribs.align ?? "") ? "right" : undefined;
      const cell = { type: "tag", name: "td", attribs: { width, valign: "top", ...(floated === undefined ? {} : { align: floated }) }, children: [column], parent: row } as unknown as Element;
      (column as Element & { parent?: unknown }).parent = cell;
      row.children.push(cell);
    });
    node.children = [table];
  }
}

/*
  The pixel width a floated table declares on itself or its first cell.
*/
/*
  Each cell's share of its row: from the widths the cells declare (all in
  percent or all in pixels), else equal.
*/
function cellWidthShares(cells: Element[]): number[] {
  const equal = cells.map(() => 100 / Math.max(cells.length, 1));
  if (cells.length < 2) return equal;
  const declared = cells.map((cell) => (cell.attribs.width ?? /(?:^|;)\s*width\s*:\s*([^;]+)/i.exec(cell.attribs.style ?? "")?.[1] ?? "").trim());
  const percents = declared.map((value) => /^(\d+(?:\.\d+)?)%$/.exec(value)?.[1]);
  const pixels = declared.map((value) => /^(\d+(?:\.\d+)?)(?:px)?$/.exec(value)?.[1]);
  const isPixelLayout = declared.every((value, index) => value === "" || pixels[index] !== undefined);
  if (isPixelLayout && pixels.some((value) => value === undefined) && pixels.some((value) => value !== undefined)) {
    /*
      Fixed-width cells (an icon, a badge, a price) beside one that takes
      the rest: the rest of the 600px email is shared by the open cells.
    */
    const fixed = pixels.reduce((sum, value) => sum + (value === undefined ? 0 : Number(value)), 0);
    const openCount = pixels.filter((value) => value === undefined).length;
    const open = Math.max(60, (600 - fixed) / openCount);
    const widths = pixels.map((value) => (value === undefined ? open : Number(value)));
    const total = widths.reduce((sum, value) => sum + value, 0);
    return widths.map((value) => Math.max(1, Math.round((value / total) * 1000) / 10));
  }
  const values = percents.every((value) => value !== undefined) ? percents : pixels.every((value) => value !== undefined) ? pixels : null;
  if (values === null) return equal;
  const numbers = values.map(Number);
  const total = numbers.reduce((sum, value) => sum + value, 0);
  if (total <= 0 || numbers.some((value) => value <= 0)) return equal;
  return numbers.map((value) => Math.max(1, Math.round((value / total) * 1000) / 10));
}

function pixelWidth(element: Element): number {
  const own = /^(\d+)(?:px)?$/.exec((element.attribs.width ?? "").trim())?.[1] ?? /(?:^|;)\s*width\s*:\s*(\d+)px/i.exec(element.attribs.style ?? "")?.[1];
  if (own !== undefined) return Number(own);
  for (const child of element.children) {
    if (child.type !== "tag") continue;
    if (["td", "th"].includes(child.name.toLowerCase())) {
      const width = /^(\d+)(?:px)?$/.exec((child.attribs.width ?? "").trim())?.[1] ?? /(?:^|;)\s*width\s*:\s*(\d+)px/i.exec(child.attribs.style ?? "")?.[1];
      return width === undefined ? 0 : Number(width);
    }
    const nested = pixelWidth(child);
    if (nested > 0) return nested;
  }
  return 0;
}

/*
  A side-by-side row whose cell holds nothing but another side-by-side row
  (icon | [title | badge | price]) is one row of columns to the reader.
  The inner cells take the outer cell's place, so the icon stays beside
  its text instead of the inner row breaking out into a section of its own.
*/
function inlineNestedRows(nodes: ParsedNode[]): void {
  for (const node of nodes) {
    if (node.type !== "tag") continue;
    inlineNestedRows(node.children);
    if (node.name.toLowerCase() !== "tr") continue;
    const cells = node.children.filter((child): child is Element => child.type === "tag" && ["td", "th"].includes(child.name.toLowerCase()));
    if (cells.filter(hasVisibleContent).length < 2) continue;
    const nextChildren: ParsedNode[] = [];
    for (const child of node.children) {
      const innerCells = child.type === "tag" && ["td", "th"].includes(child.name.toLowerCase()) ? soleInnerRowCells(child) : null;
      if (innerCells === null) {
        nextChildren.push(child);
        continue;
      }
      for (const innerCell of innerCells) (innerCell as Element & { parent?: unknown }).parent = node;
      nextChildren.push(...innerCells);
    }
    node.children = nextChildren;
  }
}

function soleInnerRowCells(cell: Element): Element[] | null {
  let current: Element = cell;
  for (let depth = 0; depth < 6; depth++) {
    const visible = current.children.filter(
      (child) => child.type === "tag" || (child.type === "text" && child.data.replace(/\u00a0/g, " ").trim().length > 0),
    );
    if (visible.length !== 1 || visible[0]!.type !== "tag") return null;
    const only = visible[0] as Element;
    const name = only.name.toLowerCase();
    if (name === "tr") {
      const innerCells = only.children.filter(
        (child): child is Element => child.type === "tag" && ["td", "th"].includes(child.name.toLowerCase()) && hasVisibleContent(child),
      );
      return innerCells.length >= 2 ? innerCells : null;
    }
    if (!["table", "tbody", "div"].includes(name)) return null;
    current = only;
  }
  return null;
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
  const parsed = parseDocument(html, { decodeEntities: true }) as unknown as { children: ParsedNode[] };
  recordActiveNodes(parsed.children, report);
  removeHiddenElements(parsed.children, report);
  wrapInlineBlockColumns(parsed.children);
  inlineNestedRows(parsed.children);
  const stylesheetRules = parseStylesheetRules(parsed.children, report);
  const context: ConversionContext = {
    document: { root: { id: "root", type: "root", parentId: null, childrenIds: [], properties: { globals: {} } } },
    ids: createIdFactory(),
    report,
    baseUrl: baseUrl ?? null,
    computedStyles: buildComputedStyles(parsed.children, stylesheetRules, report),
    leafOrder: new Map(),
    nestedHostColumn: new Map(),
  };
  const body = sourceBody(parsed.children);
  const nodes = body?.children ?? parsed.children;
  const sourceNodes = parsed.children;
  for (const node of nodes) {
    if (node.type !== "tag") continue;
    const name = node.name.toLowerCase();
    if (ACTIVE_TAGS.has(name)) {
      report.unsupportedFeatures.add(name);
      warn(report, "active-content-removed", `<${name}> was removed from the import.`);
      continue;
    }
    if (name === "table") {
      const sectionId = convertTable(node, context);
      if (sectionId !== null) {
        (context.document.root as { childrenIds: string[] }).childrenIds.push(sectionId);
      }
      continue;
    }
    const sectionId = context.ids.next("section");
    const sectionBackgroundColor = readBackgroundColor(node, context);
    context.document[sectionId] = {
      id: sectionId,
      type: "section",
      parentId: "root",
      childrenIds: [],
    properties: {
      ...readBackgroundProperties(node, context),
      ...readBlockSpacing(node, context),
        ...(node.attribs.background === undefined
          ? {}
          : (() => {
              const backgroundImageUrl = safeBackgroundUrl(node.attribs.background, context);
              return backgroundImageUrl === null ? {} : { backgroundImageUrl };
            })()),
        ...(sectionBackgroundColor === undefined ? {} : { innerBackgroundColor: sectionBackgroundColor }),
      },
    } as never;
    convertSimpleChildren([node], sectionId, context);
    if ((context.document[sectionId] as { childrenIds: string[] }).childrenIds.length > 0) {
      (context.document.root as { childrenIds: string[] }).childrenIds.push(sectionId);
    }
    else delete context.document[sectionId];
  }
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
