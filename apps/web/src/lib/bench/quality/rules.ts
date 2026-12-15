import {
  compositeOver,
  contrastRatio,
  parseColor,
  toHex,
  type Rgba,
} from "./color";
import {
  ancestors,
  backgroundImageUrl,
  countWords,
  describeImages,
  findSections,
  isHidden,
  locate,
  styleOf,
  textOf,
  visibleTextNodes,
  visibleWordCount,
  type El,
  type Parsed,
} from "./html";
import type { Defect, Severity } from "./types";

/*
  The rules table. Every rule is a pure function of the parsed rendered HTML
  and returns zero or more defects. Thresholds live in QUALITY_THRESHOLDS so
  they are tuned in one place.
*/

export const QUALITY_THRESHOLDS = {
  /*
    An email with fewer sections or words than this reads as thin.
  */
  minSections: 4,
  minWords: 76,
  minContentSections: 3,
  /*
    Gmail clips a message past 102 KB.
  */
  maxHtmlBytes: 102 * 1024,
  minBodyFontPx: 13,
  /*
    Share of visible words below minBodyFontPx before it is a defect (footers
    and legal lines are legitimately small).
  */
  maxSmallTextShare: 0.35,
  contrastBody: 4.5,
  contrastLarge: 3,
  /*
    Large text per WCAG: 24px, or 18.66px bold.
  */
  largePx: 24,
  largeBoldPx: 18.66,
} as const;

export interface Rule {
  id: string;
  severity: Severity;
  summary: string;
  check: (parsed: Parsed) => Defect[];
}

function defect(rule: string, fields: Omit<Defect, "rule">): Defect {
  return { rule, ...fields };
}

const SAMPLE_HOSTS =
  /^(?:https?:)?\/\/(?:placehold\.co|via\.placeholder\.com|dummyimage\.com|placeholder\.com|placekitten\.com|fakeimg\.pl)\//i;

/*
  Mirrors isSampleImageSrc in studio/add-blocks/preview-image-fill (empty or
  placehold.co), plus the other common placeholder hosts.
*/
export function isSampleImage(src: string): boolean {
  return src.trim().length === 0 || SAMPLE_HOSTS.test(src.trim());
}

const placeholderImage: Rule = {
  id: "placeholder-image",
  severity: "blocker",
  summary:
    "A grey sample image (placehold.co and similar) is still in the email. A logo placeholder is major, any other is a blocker.",
  check: (parsed) => {
    const out: Defect[] = [];
    for (const image of describeImages(parsed)) {
      if (!isSampleImage(image.src)) continue;
      const severity: Severity = image.isLogo ? "major" : "blocker";
      out.push(
        defect("placeholder-image", {
          severity: severity,
          message: image.isLogo
            ? "Logo placeholder image left in the email."
            : "Grey placeholder image left in the email.",
          locator: locate(image.element),
        }),
      );
    }
    for (const el of parsed.elements) {
      const url = backgroundImageUrl(el);
      if (url !== null && isSampleImage(url))
        out.push(
          defect("placeholder-image", {
            severity: "blocker",
            message: "Placeholder background image left in the email.",
            locator: locate(el),
          }),
        );
    }
    return out;
  },
};

function countRealImages(parsed: Parsed): number {
  const images = describeImages(parsed).filter(
    (image) =>
      !image.isTrackingPixel && !image.isLogo && !isSampleImage(image.src),
  );
  const backgrounds = parsed.elements.filter((el) => {
    const url = backgroundImageUrl(el);
    return url !== null && !isSampleImage(url);
  });
  return images.length + backgrounds.length;
}

const noRealImage: Rule = {
  id: "no-real-image",
  severity: "major",
  summary:
    "Text-only: no photo or illustration other than logos, icons and placeholders.",
  check: (parsed) =>
    countRealImages(parsed) === 0
      ? [
          defect("no-real-image", {
            severity: "major",
            message:
              "The email has no real image (only text, logos or placeholders).",
            locator: "document",
          }),
        ]
      : [],
};

const tooShort: Rule = {
  id: "too-short",
  severity: "major",
  summary: "Very short: few sections or a low visible word count.",
  check: (parsed) => {
    const sections = findSections(parsed);
    const words = visibleWordCount(parsed);
    const reasons: string[] = [];
    if (sections.length < QUALITY_THRESHOLDS.minSections)
      reasons.push(
        `${sections.length} section(s), want at least ${QUALITY_THRESHOLDS.minSections}`,
      );
    if (words < QUALITY_THRESHOLDS.minWords)
      reasons.push(
        `${words} visible word(s), want at least ${QUALITY_THRESHOLDS.minWords}`,
      );
    return reasons.length > 0
      ? [
          defect("too-short", {
            severity: "major",
            message: `The email is very short: ${reasons.join("; ")}.`,
            locator: "document",
          }),
        ]
      : [];
  },
};

function hasContent(section: El): boolean {
  if (visibleWordCount(section) > 0) return true;
  const descendants = [section, ...parsedDescendants(section)];
  return descendants.some(
    (el) =>
      (el.name === "img" && !isTrackingImg(el)) ||
      el.name === "a" ||
      backgroundImageUrl(el) !== null,
  );
}

function isTrackingImg(el: El): boolean {
  const width = Number.parseFloat(el.attribs.width ?? "");
  return !Number.isNaN(width) && width <= 1;
}

function parsedDescendants(root: El): El[] {
  const out: El[] = [];
  function visit(node: El): void {
    for (const child of node.children) {
      if ("attribs" in child) {
        out.push(child as El);
        visit(child as El);
      }
    }
  }
  visit(root);
  return out;
}

const emptySection: Rule = {
  id: "empty-section",
  severity: "major",
  summary: "A section with no text, image or link (only dividers and spacers).",
  check: (parsed) =>
    findSections(parsed)
      .filter((section) => !hasContent(section))
      .map((section, index) =>
        defect("empty-section", {
          severity: "major",
          message: `Section ${index + 1} of the empty ones has only dividers or spacers.`,
          locator: locate(section),
        }),
      ),
};

const textOnImageWithoutScrim: Rule = {
  id: "text-on-image-no-scrim",
  severity: "major",
  summary:
    "Text sits on a background image with no semi-transparent overlay between them.",
  check: (parsed) => {
    const out: Defect[] = [];
    for (const el of parsed.elements) {
      const url = backgroundImageUrl(el);
      if (url === null || isSampleImage(url) || visibleWordCount(el) === 0)
        continue;
      const hasScrim =
        parsedDescendants(el).some((child) => {
          const color = parseColor(styleOf(child)["background-color"]);
          return color !== null && color.a > 0.1 && color.a < 1;
        }) || /gradient/i.test(styleOf(el)["background-image"] ?? "");
      if (!hasScrim)
        out.push(
          defect("text-on-image-no-scrim", {
            severity: "major",
            message:
              "Text is laid over a background image with no overlay color, so readability depends on the photo.",
            locator: locate(el),
          }),
        );
    }
    return out;
  },
};

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

const COUNT_PHRASE = new RegExp(
  `\\b(\\d{1,2}|${Object.keys(NUMBER_WORDS).join("|")})\\s+(?:[a-z'-]+\\s+){0,2}?[a-z]{3,}s\\b`,
  "i",
);

export function readClaimedCount(headingText: string): number | null {
  const match = COUNT_PHRASE.exec(headingText);
  const token = match?.[1]?.toLowerCase();
  if (token === undefined) return null;
  const count = NUMBER_WORDS[token] ?? Number.parseInt(token, 10);
  return count >= 2 && count <= 12 ? count : null;
}

function headingLevel(el: El): number | null {
  const match = /^h([1-6])$/.exec(el.name);
  return match?.[1] === undefined ? null : Number.parseInt(match[1], 10);
}

const countMismatch: Rule = {
  id: "count-mismatch",
  severity: "major",
  summary:
    'A heading promises a number ("Six picks") but the items that follow are a different count.',
  check: (parsed) => {
    const out: Defect[] = [];
    parsed.elements.forEach((heading, index) => {
      const level = headingLevel(heading);
      if (level === null || isHidden(heading)) return;
      const claimed = readClaimedCount(textOf(heading));
      if (claimed === null) return;
      const following = parsed.elements.slice(index + 1);
      const stop = following.findIndex((el) => {
        const other = headingLevel(el);
        return other !== null && other <= level;
      });
      const span = stop < 0 ? following : following.slice(0, stop);
      const subHeadings = span.filter(
        (el) => headingLevel(el) === level + 1 && !isHidden(el),
      ).length;
      const listItems = span.filter((el) => el.name === "li").length;
      const actual =
        subHeadings >= 2 ? subHeadings : listItems >= 2 ? listItems : null;
      if (actual !== null && actual !== claimed) {
        out.push(
          defect("count-mismatch", {
            severity: "major",
            message: `Heading promises ${claimed} but ${actual} item(s) follow.`,
            locator: locate(heading),
          }),
        );
      }
    });
    return out;
  },
};

const imageAlt: Rule = {
  id: "image-missing-alt",
  severity: "minor",
  summary: "An image has no alt attribute.",
  check: (parsed) =>
    describeImages(parsed)
      .filter(
        (image) =>
          !image.isTrackingPixel && image.element.attribs.alt === undefined,
      )
      .map((image) =>
        defect("image-missing-alt", {
          severity: "minor",
          message: "Image has no alt attribute.",
          locator: locate(image.element),
        }),
      ),
};

const badLink: Rule = {
  id: "bad-link",
  severity: "major",
  summary: 'A link with an empty, "#" or javascript: href.',
  check: (parsed) =>
    parsed.elements
      .filter((el) => el.name === "a")
      .filter((el) => {
        const href = (el.attribs.href ?? "").trim();
        return href === "" || href === "#" || /^javascript:/i.test(href);
      })
      .map((el) =>
        defect("bad-link", {
          severity: "major",
          message: `Link has an unusable href (${JSON.stringify(el.attribs.href ?? "")}).`,
          locator: locate(el),
        }),
      ),
};

export function isButtonLike(el: El): boolean {
  if (el.name !== "a") return false;
  const style = styleOf(el);
  const background = parseColor(style["background-color"]);
  const hasFill = background !== null && background.a > 0;
  const hasBorder =
    (style.border ?? "").length > 0 && !/^(?:none|0)/i.test(style.border ?? "");
  const hasPadding = /padding/.test(el.attribs.style ?? "");
  return (hasFill || hasBorder) && hasPadding;
}

const noCta: Rule = {
  id: "no-cta",
  severity: "major",
  summary: "No call-to-action button (a filled or bordered, padded link).",
  check: (parsed) =>
    parsed.elements.some(isButtonLike)
      ? []
      : [
          defect("no-cta", {
            severity: "major",
            message: "The email has no CTA button.",
            locator: "document",
          }),
        ],
};

function chainValue(start: El, property: string): string | undefined {
  for (const el of [start, ...ancestors(start)]) {
    const value = styleOf(el)[property];
    if (value !== undefined) return value;
  }
  return undefined;
}

function pxOf(value: string | undefined): number | null {
  const match = /^\s*(\d+(?:\.\d+)?)px/.exec(value ?? "");
  return match?.[1] === undefined ? null : Number.parseFloat(match[1]);
}

function isBold(el: El): boolean {
  if (/^h[1-6]$/.test(el.name) || el.name === "strong" || el.name === "b")
    return true;
  const weight = chainValue(el, "font-weight");
  return (
    weight !== undefined &&
    (/bold/i.test(weight) || Number.parseInt(weight, 10) >= 600)
  );
}

function hasBoldAncestor(el: El): boolean {
  return [el, ...ancestors(el)].some(
    (item) =>
      /^h[1-6]$/.test(item.name) ||
      item.name === "strong" ||
      item.name === "b" ||
      /bold|^[6-9]00$/i.test(styleOf(item)["font-weight"] ?? ""),
  );
}

/*
  The colour a text node sits on, or null when it cannot be known from inline
  styles (a background image with no fallback colour).
*/
function backgroundBehind(start: El): Rgba | null {
  const layers: Rgba[] = [];
  let base: Rgba | null = null;
  let isUnknown = false;
  for (const el of [start, ...ancestors(start)]) {
    const style = styleOf(el);
    const color = parseColor(
      style["background-color"] ??
        (/^#|^rgb/i.test(style.background ?? "")
          ? style.background
          : undefined),
    );
    if (color !== null && color.a > 0) {
      if (color.a >= 1) {
        base = color;
        break;
      }
      layers.push(color);
    } else if (backgroundImageUrl(el) !== null) {
      isUnknown = true;
      break;
    }
    const bgcolorAttribute = parseColor(el.attribs.bgcolor);
    if (bgcolorAttribute !== null) {
      base = bgcolorAttribute;
      break;
    }
  }
  if (isUnknown) return null;
  let result: Rgba = base ?? { r: 255, g: 255, b: 255, a: 1 };
  for (const layer of layers.reverse()) result = compositeOver(layer, result);
  return result;
}

const lowContrast: Rule = {
  id: "low-contrast",
  severity: "major",
  summary:
    "Text contrast under 4.5:1 (3:1 for large text), from inline colours where both are known.",
  check: (parsed) => {
    const seen = new Set<string>();
    const out: Defect[] = [];
    for (const { text, parent } of visibleTextNodes(parsed)) {
      if (
        parent.name === "a" &&
        parseColor(chainValue(parent, "color")) === null
      )
        continue;
      const foreground = parseColor(chainValue(parent, "color"));
      if (foreground === null) continue;
      const background = backgroundBehind(parent);
      if (background === null) continue;
      const size = pxOf(chainValue(parent, "font-size"));
      const isLarge =
        size !== null &&
        (size >= QUALITY_THRESHOLDS.largePx ||
          (size >= QUALITY_THRESHOLDS.largeBoldPx &&
            isBold(parent) &&
            hasBoldAncestor(parent)));
      const required = isLarge
        ? QUALITY_THRESHOLDS.contrastLarge
        : QUALITY_THRESHOLDS.contrastBody;
      const effective =
        foreground.a < 1 ? compositeOver(foreground, background) : foreground;
      const ratio = contrastRatio(effective, background);
      if (ratio >= required) continue;
      const key = `${toHex(effective)}|${toHex(background)}|${isLarge}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(
        defect("low-contrast", {
          severity: "major",
          message: `Contrast ${ratio.toFixed(2)}:1 for ${toHex(effective)} on ${toHex(background)}, needs ${required}:1 (${isLarge ? "large" : "body"} text).`,
          locator: `${locate(parent)} "${text.slice(0, 30)}"`,
        }),
      );
    }
    return out;
  },
};

const smallFont: Rule = {
  id: "small-font",
  severity: "minor",
  summary: "More than a third of the visible words are under 13px.",
  check: (parsed) => {
    let total = 0;
    let small = 0;
    for (const { text, parent } of visibleTextNodes(parsed)) {
      const words = countWords(text);
      total += words;
      const size = pxOf(chainValue(parent, "font-size"));
      if (size !== null && size < QUALITY_THRESHOLDS.minBodyFontPx)
        small += words;
    }
    return total > 0 && small / total > QUALITY_THRESHOLDS.maxSmallTextShare
      ? [
          defect("small-font", {
            severity: "minor",
            message: `${small} of ${total} words are under ${QUALITY_THRESHOLDS.minBodyFontPx}px.`,
            locator: "document",
          }),
        ]
      : [];
  },
};

function isUnsubscribeLink(el: El): boolean {
  if (el.name !== "a") return false;
  return /unsub|opt-?out|manage[-_ ]?(?:preferences|subscription)/i.test(
    `${el.attribs.href ?? ""} ${textOf(el)}`,
  );
}

const noUnsubscribe: Rule = {
  id: "no-unsubscribe",
  severity: "major",
  summary: "No unsubscribe link.",
  check: (parsed) =>
    parsed.elements.some(isUnsubscribeLink)
      ? []
      : [
          defect("no-unsubscribe", {
            severity: "major",
            message: "The email has no unsubscribe link.",
            locator: "document",
          }),
        ],
};

const noPreheader: Rule = {
  id: "no-preheader",
  severity: "minor",
  summary: "No hidden preheader text near the top of the body.",
  check: (parsed) => {
    const body = parsed.elements.find((el) => el.name === "body");
    const candidates = parsed.elements.filter((el) => {
      if (body === undefined || !ancestors(el).includes(body)) return false;
      const style = styleOf(el);
      const isHiddenStyle =
        style.display?.toLowerCase() === "none" ||
        Number.parseFloat(style["max-height"] ?? "") === 0 ||
        Number.parseFloat(style["font-size"] ?? "") === 0 ||
        style.opacity === "0";
      return (
        isHiddenStyle &&
        countWords(textOf(el)) >= 2 &&
        !["style", "script"].includes(el.name)
      );
    });
    return candidates.length > 0
      ? []
      : [
          defect("no-preheader", {
            severity: "minor",
            message: "The email has no hidden preheader text.",
            locator: "body",
          }),
        ];
  },
};

const htmlTooLarge: Rule = {
  id: "html-too-large",
  severity: "major",
  summary: "HTML over 102 KB, which Gmail clips.",
  check: (parsed) => {
    const bytes = new TextEncoder().encode(parsed.html).length;
    return bytes > QUALITY_THRESHOLDS.maxHtmlBytes
      ? [
          defect("html-too-large", {
            severity: "major",
            message: `HTML is ${(bytes / 1024).toFixed(1)} KB, over the 102 KB Gmail clipping limit.`,
            locator: "document",
          }),
        ]
      : [];
  },
};

export const RULES: readonly Rule[] = [
  placeholderImage,
  noRealImage,
  tooShort,
  emptySection,
  textOnImageWithoutScrim,
  countMismatch,
  imageAlt,
  badLink,
  noCta,
  lowContrast,
  smallFont,
  noUnsubscribe,
  noPreheader,
  htmlTooLarge,
];
