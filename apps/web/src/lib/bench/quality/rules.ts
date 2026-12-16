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
  chainValue,
  countWords,
  describeImages,
  findSections,
  isHidden,
  locate,
  pxOf,
  styleOf,
  textOf,
  visibleTextNodes,
  visibleWordCount,
  type El,
  type Parsed,
} from "./html";
import {
  columnCells,
  contentImages,
  describeColor,
  dividerShapeOf,
  hasImageShape,
  documentShape,
  findGridIssues,
  isSameColor,
  documentLeaves,
  leafSequence,
  sectionColors,
} from "./structure";
import { estimateScreens } from "./screens";
import {
  alignmentSequence,
  alignmentZigzags,
  headingAndBodySizes,
  maskUses,
  ruleSpacing,
  sectionGaps,
  shortStackedItems,
  sparseImageTextRows,
} from "./layout";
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
  /*
    Imagery is the biggest visual lever: an email needs a picture for about
    every second band (the header and footer are the usual exceptions) and
    never fewer than three. Calibrated on the owner's labels: both winners and
    losers had one to four images, and the pairs he preferred had at least
    three.
  */
  minContentImages: 3,
  /*
    Email Love audit (55 emails): image-led emails carry about two content
    images per screen of 900px (median 7 over 3.55 screens). That is the
    target. The line a real email must clear is lower: three quarters of the
    target (1.5 per screen) because the audit's minimum was 3 at every length
    from 2.5 screens up, so the median is a goal and not a pass mark.
  */
  imagesPerScreenTarget: 2,
  imagesPerScreenFloorShare: 0.75,
  /*
    Past this many screens an email needs at least minContentImages pictures.
  */
  shortScreens: 2.5,
  /*
    no-image-shape applies to an image-led email at least this long.
  */
  shapeMinScreens: 2.5,
  shapeMinImages: 3,
  /*
    The logo belongs in the header: the first bands of the email.
  */
  headerSections: 2,
  /*
    An email with fewer distinct band shapes than this reads as the same band
    repeated.
  */
  minDistinctShapes: 4,
  /*
    More than this share of body words in a serif family is a serif email.
  */
  maxSerifShare: 0.5,
  /*
    A picture beside text wants text covering at least this share of the
    picture's height; two or more rows under it read as half-empty rows.
    Calibration round 2: every alternating-row draft the owner faulted ("3 rows
    with short text should be 3 columns", "lacks text to justify rows") sat
    at 0.28 to 0.55.
  */
  maxRowTextFill: 0.6,
  minSparseRows: 2,
  /*
    Calibration round 3: a picture column under this share of its row is a
    thumbnail, and short copy beside it is a list item the owner liked (the
    preferred design's photo rows sit at 27%). The rows he faulted in round 2
    gave the picture 45%.
  */
  minRowPhotoShare: 1 / 3,
  /*
    Full-width items (a heading and a line) whose lines fill under this share
    of the row, stacked this many deep, would read better as columns.
  */
  maxItemLineShare: 0.5,
  minStackedItems: 3,
  /*
    One non-rectangular mask in more than this many places (rows of columns
    or sections) is a gimmick. Three arches in one grid row are one place;
    an arch on the hero and on one grid was liked, so two places are fine.
  */
  maxMaskPlaces: 2,
  /*
    White space between two text sections on the same background.
  */
  minSectionGapPx: 32,
  /*
    The largest heading should be at least this many times the body size.
  */
  minHeadingToBodyRatio: 2.5,
  /*
    A band color whose every channel is at least this is white.
  */
  minWhiteChannel: 0xf8,
  /*
    More than this many bands framed by a pair of shaped dividers repeats the
    effect.
  */
  maxFramedBands: 1,
  /*
    A plain divider whose space to the next heading is at least this many
    times its space to the copy above, and at least minRuleSpaceDifferencePx
    more, sits off center (round 3 note: 32px above, 72px below).
  */
  maxRuleSpaceRatio: 2,
  minRuleSpaceDifferencePx: 24,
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
    "A grey sample image (placehold.co and similar) is still in the email. A logo placeholder is minor (no-logo charges it), any other is a blocker.",
  check: (parsed) => {
    const out: Defect[] = [];
    for (const image of describeImages(parsed)) {
      if (!isSampleImage(image.src)) continue;
      /*
        A placeholder logo is already charged as a major by no-logo (the
        header has no real logo), so it is only a minor here: one cause is not
        charged twice.
      */
      const severity: Severity = image.isLogo ? "minor" : "blocker";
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

export function countRealImages(parsed: Parsed): number {
  return contentImages(parsed, isSampleImage).length;
}

/*
  How many content images an email of this length should carry: three quarters
  of the audit's two-per-screen target (1.5 per screen, rounded), at least one,
  and at least three once the email is longer than 2.5 screens (the audit's
  minimum at every length from there up). See screens.ts for how length is
  estimated and how far to trust it.
*/
export function requiredImages(screens: number): number {
  const scaled = Math.round(
    screens *
      QUALITY_THRESHOLDS.imagesPerScreenTarget *
      QUALITY_THRESHOLDS.imagesPerScreenFloorShare,
  );
  const floor =
    screens > QUALITY_THRESHOLDS.shortScreens
      ? QUALITY_THRESHOLDS.minContentImages
      : 1;
  return Math.max(floor, scaled);
}

/*
  Text-only is a blocker (the biggest visual lever is missing entirely); fewer
  pictures than the email's rendered length calls for is a major.
*/
const imagePoor: Rule = {
  id: "image-poor",
  severity: "major",
  summary:
    "Too few real content images for the estimated length of the email (about 2 per 900px screen is the audit target, 1.5 per screen is the line, at least 3 past 2.5 screens). Blocker when there are none. Logos, icons, dividers and placeholders do not count.",
  check: (parsed) => {
    const count = countRealImages(parsed);
    const screens = estimateScreens(parsed);
    const required = requiredImages(screens);
    if (count === 0)
      return [
        defect("image-poor", {
          severity: "blocker",
          message:
            "Text-only: the email has no real image (only text, logos, dividers or placeholders).",
          locator: "document",
        }),
      ];
    return count < required
      ? [
          defect("image-poor", {
            severity: "major",
            message: `Image-poor: ${count} real image(s) over about ${screens.toFixed(1)} screen(s), want at least ${required} (target ${Math.round(screens * QUALITY_THRESHOLDS.imagesPerScreenTarget)}).`,
            locator: "document",
          }),
        ]
      : [];
  },
};

function isLogoCandidate(
  image: ReturnType<typeof describeImages>[number],
): boolean {
  if (image.isTrackingPixel || isSampleImage(image.src)) return false;
  if (dividerShapeOf(image.src) !== null) return false;
  const hasLogoName =
    /logo/i.test(image.element.attribs.alt ?? "") || /logo/i.test(image.src);
  if (hasLogoName) return true;
  /* A small image with no logo name: a logo unless it is icon-sized. */
  return image.width !== null && image.width >= 48 && image.width < 200;
}

const noLogo: Rule = {
  id: "no-logo",
  severity: "major",
  summary:
    "No real logo image in the header (the first bands). A sample placeholder or a text brand name does not count.",
  check: (parsed) => {
    const header = findSections(parsed).slice(
      0,
      QUALITY_THRESHOLDS.headerSections,
    );
    const hasLogo = describeImages(parsed).some(
      (image) =>
        isLogoCandidate(image) &&
        header.some((section) => ancestors(image.element).includes(section)),
    );
    return hasLogo
      ? []
      : [
          defect("no-logo", {
            severity: "major",
            message:
              "No real logo in the header, so the reader cannot tell which brand this is.",
            locator: "header",
          }),
        ];
  },
};

/*
  Exact duplicates only: the same stored picture, even at another crop. Near
  duplicates (three bean photos with the same subject, colors and angle) need
  pixel data and are left to the visual judge.
*/
const duplicateImages: Rule = {
  id: "duplicate-images",
  severity: "major",
  summary:
    "The same picture is used more than once in the content. Near-duplicates need the visual judge.",
  check: (parsed) => {
    const seen = new Map<string, number>();
    const first = new Map<string, El>();
    for (const image of contentImages(parsed, isSampleImage)) {
      seen.set(image.identity, (seen.get(image.identity) ?? 0) + 1);
      if (!first.has(image.identity)) first.set(image.identity, image.element);
    }
    return [...seen]
      .filter(([, count]) => count > 1)
      .map(([identity, count]) =>
        defect("duplicate-images", {
          severity: "major",
          message: `The same image is used ${count} times (${identity.slice(-40)}).`,
          locator: locate(first.get(identity)!),
        }),
      );
  },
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

/*
  The renderer writes a section divider as a section holding one picture whose
  src is <origin>/d/v1/<shape>-<direction>-...png, and a plain divider as an
  <hr>. Both are readable from the HTML, so the signature is reliable. A
  "straight" shape is a flat seam, not a decorative one.
*/
export function isShapeDividerSection(parsed: Parsed, section: El): boolean {
  const images = parsed.elements.filter(
    (el) => el.name === "img" && ancestors(el).includes(section),
  );
  const shape = images
    .map((img) => dividerShapeOf(img.attribs.src ?? ""))
    .find((value) => value !== null);
  return (
    shape !== undefined &&
    shape !== null &&
    shape !== "straight" &&
    visibleWordCount(section) === 0
  );
}

const dividerSandwich: Rule = {
  id: "divider-sandwich",
  severity: "major",
  summary:
    "A decorative shape divider (wave, slant, curve, zigzag) has a plain divider line directly above or below it, which cancels its effect.",
  check: (parsed) => {
    const sections = findSections(parsed);
    const out: Defect[] = [];
    sections.forEach((section, index) => {
      if (!isShapeDividerSection(parsed, section)) return;
      const above = sections[index - 1];
      const below = sections[index + 1];
      const aboveLeaves =
        above === undefined ? [] : leafSequence(parsed, above);
      const belowLeaves =
        below === undefined ? [] : leafSequence(parsed, below);
      const side =
        aboveLeaves.at(-1) === "hr"
          ? "above"
          : belowLeaves[0] === "hr"
            ? "below"
            : null;
      if (side !== null)
        out.push(
          defect("divider-sandwich", {
            severity: "major",
            message: `A plain divider line sits directly ${side} a shape divider.`,
            locator: locate(section),
          }),
        );
    });
    return out;
  },
};

const unevenGrid: Rule = {
  id: "uneven-grid",
  severity: "minor",
  summary:
    "An image grid whose column gap differs from its row gap, or whose columns differ in height (read from inline styles only).",
  check: (parsed) => {
    const counted = new Set(
      contentImages(parsed, isSampleImage).map((image) => image.element),
    );
    return findGridIssues(parsed, (img) => counted.has(img)).map((issue) =>
      defect("uneven-grid", {
        severity: "minor",
        message: issue.message,
        locator: locate(issue.element),
      }),
    );
  },
};

/*
  Every section on one background color (a photo band is imagery, not a color
  band, and does not rescue the rest).
*/
function isFlatColor(parsed: Parsed): boolean {
  const sections = findSections(parsed);
  if (sections.length < 2) return false;
  /*
    A background color change between sections is a valid transition (40 of
    154 audited transitions), so any two distinct band colors end the rule.
    The band is the section's own background, or the full-bleed wrapper
    color around it when the section sets none. No shaped divider is ever
    required.
  */
  const colors = sections
    .map(sectionColors)
    .filter((item) => !item.hasBackgroundImage)
    .map((item) => item.inner ?? item.outer);
  const known = colors.filter((color) => color !== null);
  const first = known[0];
  return (
    first === undefined ||
    (known.length === colors.length &&
      known.every((color) => isSameColor(color, first)))
  );
}

/*
  Minor since calibration round 3. With the content held fixed the owner rated
  a one-color design the same as the banded design in 6 of 14 pairs and
  preferred the banded one in 7, so a one-color email loses one minor here
  and one more from plain-hero: the credit for color is bounded at the 6
  points of the "same" band.
*/
const flatColor: Rule = {
  id: "flat-color",
  severity: "minor",
  summary:
    "Every section has the same background color: no brand or accent band, so the email has no color variety. A color change between adjacent sections is a valid transition; no shaped divider is required.",
  check: (parsed) =>
    isFlatColor(parsed)
      ? [
          defect("flat-color", {
            severity: "minor",
            message:
              "Every section sits on the same background color; no brand or accent color is used as a band.",
            locator: "document",
          }),
        ]
      : [],
};

const SERIF_FAMILIES =
  /^(?:georgia|times(?: new roman)?|garamond|palatino(?: linotype)?|baskerville|cambria|book antiqua|didot|bodoni|playfair display|merriweather|lora|libre baskerville|crimson(?: text| pro)?|cormorant(?: garamond)?|eb garamond|source serif(?: pro)?|pt serif|noto serif|dm serif(?: display| text)?|fraunces|serif)$/i;
const SANS_FAMILIES =
  /^(?:arial|helvetica(?: neue)?|verdana|tahoma|trebuchet ms|inter|roboto|open sans|lato|montserrat|poppins|segoe ui|system-ui|-apple-system|blinkmacsystemfont|calibri|futura|gill sans|avenir(?: next)?|nunito|work sans|dm sans|manrope|sans-serif)$/i;

export function fontClassOf(
  fontFamily: string | undefined,
): "serif" | "sans" | "other" {
  if (fontFamily === undefined) return "other";
  const families = fontFamily
    .split(",")
    .map((family) => family.trim().replace(/^["']|["']$/g, ""));
  const first = families[0] ?? "";
  if (SERIF_FAMILIES.test(first)) return "serif";
  if (SANS_FAMILIES.test(first)) return "sans";
  const last = families.at(-1) ?? "";
  if (/^sans-serif$/i.test(last)) return "sans";
  if (/^serif$/i.test(last)) return "serif";
  return "other";
}

/*
  Web-safe serif stacks an email falls back to when nobody chose a face. When
  the first family is one of these, the copy is in the generic fallback serif
  (Georgia, Times and friends). When a named brand face comes first (Playfair
  Display, a licensed face, anything not on this list) the serif was chosen on
  purpose and is left alone.
*/
const GENERIC_SERIF_FIRST =
  /^(?:georgia|times(?: new roman)?|palatino(?: linotype)?|book antiqua|cambria|serif)$/i;

export function isGenericFallbackSerif(
  fontFamily: string | undefined,
): boolean {
  if (fontFamily === undefined) return false;
  const first = (fontFamily.split(",")[0] ?? "")
    .trim()
    .replace(/^["']|["']$/g, "");
  return GENERIC_SERIF_FIRST.test(first);
}

/*
  Words of body copy (headings excluded) by font class: a generic fallback
  serif, any other serif, sans, other.
*/
export function bodyFontWords(parsed: Parsed): {
  genericSerif: number;
  serif: number;
  sans: number;
} {
  const words = { genericSerif: 0, serif: 0, sans: 0 };
  for (const { text, parent } of visibleTextNodes(parsed)) {
    if ([parent, ...ancestors(parent)].some((el) => /^h[1-6]$/.test(el.name)))
      continue;
    const count = countWords(text);
    if (count < 3) continue;
    const family = chainValue(parent, "font-family");
    const kind = fontClassOf(family);
    if (kind === "serif") {
      words.serif += count;
      if (isGenericFallbackSerif(family)) words.genericSerif += count;
    } else if (kind === "sans") words.sans += count;
  }
  return words;
}

const serifBody: Rule = {
  id: "serif-body",
  severity: "minor",
  summary:
    "Body copy is set in a generic fallback serif stack (Georgia or Times with no named brand face first). Sans is the default (89% of 55 audited emails); a named serif face is read as a deliberate brand choice and is not flagged.",
  check: (parsed) => {
    const words = bodyFontWords(parsed);
    const total = words.serif + words.sans;
    return total > 0 &&
      words.genericSerif / total > QUALITY_THRESHOLDS.maxSerifShare
      ? [
          defect("serif-body", {
            severity: "minor",
            message: `${words.genericSerif} of ${total} body words are set in a generic fallback serif (Georgia or Times with no brand face before it).`,
            locator: "document",
          }),
        ]
      : [];
  },
};

/*
  Real emails shape their pictures often (audit: rounded corners in 17 of 55,
  circles 14, cut-outs 15, arches 4). A longer image-led email whose pictures
  are all hard rectangles loses a little. The renderer writes every shape
  (circle, pill, arches, leaf, tab, drop, soft and the corner radius) as a
  non-zero border-radius on the <img> (see ImageBlockView), so that is the
  signature; a radius or mask on the image's own cell counts too.
*/
const noImageShape: Rule = {
  id: "no-image-shape",
  severity: "minor",
  summary:
    "A longer image-led email (over 2.5 screens, 3 or more content images) where no content image has a rounded or shaped treatment (border-radius on the image or its cell, a circle, arch or mask).",
  check: (parsed) => {
    const images = contentImages(parsed, isSampleImage);
    if (images.length < QUALITY_THRESHOLDS.shapeMinImages) return [];
    const screens = estimateScreens(parsed);
    if (screens <= QUALITY_THRESHOLDS.shapeMinScreens) return [];
    if (images.some((image) => hasImageShape(image.element))) return [];
    return [
      defect("no-image-shape", {
        severity: "minor",
        message: `All ${images.length} content images are hard rectangles over about ${screens.toFixed(1)} screens; real emails round, circle or arch at least one.`,
        locator: "document",
      }),
    ];
  },
};

/*
  Two plain rules with nothing but spacing between them. The audit found 36 of
  154 transitions next to another divider, always one composed stack (an
  ornament between hairlines, a band framed by rules); two unrelated plain
  dividers never stacked. A composed stack has text, an image or a shape
  between its rules, so it is not touched.
*/
const stackedDividers: Rule = {
  id: "stacked-dividers",
  severity: "major",
  summary:
    "Two plain horizontal rules with nothing but spacing between them (no text, image, button or shape divider).",
  check: (parsed) => {
    const out: Defect[] = [];
    let previous: El | null = null;
    for (const leaf of documentLeaves(parsed)) {
      if (leaf.kind === "hr") {
        if (previous !== null)
          out.push(
            defect("stacked-dividers", {
              severity: "major",
              message:
                "Two plain dividers sit back to back with only spacing between them.",
              locator: locate(leaf.element),
            }),
          );
        previous = leaf.element;
      } else previous = null;
    }
    return out;
  },
};

const lowVariety: Rule = {
  id: "low-variety",
  severity: "major",
  summary:
    "Fewer than 4 distinct section shapes (columns, image, button, heading, background), or the same shape twice in a row.",
  check: (parsed) => {
    const shape = documentShape(parsed, {
      isSample: isSampleImage,
      isButtonLike,
    });
    const keys = shape.keys.filter((key) => key !== "divider");
    const distinct = new Set(keys).size;
    const repeats = keys.filter(
      (key, index) => index > 0 && keys[index - 1] === key,
    );
    const reasons: string[] = [];
    if (distinct < QUALITY_THRESHOLDS.minDistinctShapes)
      reasons.push(
        `${distinct} distinct section shape(s), want at least ${QUALITY_THRESHOLDS.minDistinctShapes}`,
      );
    if (repeats.length > 0)
      reasons.push(`${repeats.length} section(s) repeat the shape above them`);
    return reasons.length > 0
      ? [
          defect("low-variety", {
            severity: "major",
            message: `Low variety: ${reasons.join("; ")}.`,
            locator: "document",
          }),
        ]
      : [];
  },
};

function countedImages(parsed: Parsed): Set<El> {
  return new Set(
    contentImages(parsed, isSampleImage).map((image) => image.element),
  );
}

/*
  Owner, calibration round 2: "leaf mask strange and overused", "shapes nice
  in moderation", "mask shapes make sense for the image content". One shape
  for a whole grid is a treatment; the same cut on picture after picture down
  the email is a gimmick. Uniform rounded corners are not a mask.
*/
const maskOveruse: Rule = {
  id: "mask-overuse",
  severity: "minor",
  summary:
    "One non-rectangular image mask (leaf, arch, circle, pill, tab or drop) repeated in more than two places (rows of columns or sections). A whole grid in one shape is one place.",
  check: (parsed) => {
    const images = contentImages(parsed, isSampleImage).map(
      (image) => image.element,
    );
    return maskUses(parsed, images)
      .filter((use) => use.places > QUALITY_THRESHOLDS.maxMaskPlaces)
      .map((use) =>
        defect("mask-overuse", {
          severity: "minor",
          message: `The ${use.shape} mask is used on ${use.images.length} images in ${use.places} places; vary the shapes or keep one to a single grid.`,
          locator: locate(use.images[0]!),
        }),
      );
  },
};

/*
  Owner, calibration round 2: "3 rows with short text should be 3 columns",
  "3-row section lacks text to justify rows". Two cases: pictures beside a
  caption too short to fill the row, and full-width items whose one line
  fills under half the row.
*/
const sparseTextRows: Rule = {
  id: "sparse-text-rows",
  severity: "major",
  summary:
    "Stacked rows whose text fills well under the row: two or more picture-and-text rows where the text covers under 60% of the picture's height (thumbnails under a third of the row are exempt), or three or more full-width heading-and-line items under half a line each. They would read better as columns.",
  check: (parsed) => {
    const counted = countedImages(parsed);
    const out: Defect[] = [];
    const sparse = sparseImageTextRows(parsed, {
      isCounted: (img) => counted.has(img),
      maxFill: QUALITY_THRESHOLDS.maxRowTextFill,
      minPhotoShare: QUALITY_THRESHOLDS.minRowPhotoShare,
    });
    if (sparse.length >= QUALITY_THRESHOLDS.minSparseRows)
      out.push(
        defect("sparse-text-rows", {
          severity: "major",
          message: `${sparse.length} picture-and-text rows carry text covering ${sparse.map((row) => `${Math.round(row.fill * 100)}%`).join(", ")} of the picture's height; short copy like this reads better as columns.`,
          locator: locate(sparse[0]!.row),
        }),
      );
    for (const run of shortStackedItems(
      parsed,
      QUALITY_THRESHOLDS.maxItemLineShare,
    ))
      if (run.length >= QUALITY_THRESHOLDS.minStackedItems)
        out.push(
          defect("sparse-text-rows", {
            severity: "major",
            message: `${run.length} full-width items of one short line each are stacked as rows; they would read better as columns.`,
            locator: locate(run[0]!),
          }),
        );
    return out;
  },
};

/*
  Owner, calibration round 2: "alignment zigzag (left hero, centered text,
  right image)". Three bands in a row on three different sides.
*/
const alignmentZigzag: Rule = {
  id: "alignment-zigzag",
  severity: "minor",
  summary:
    "Three adjacent bands sit on three different sides (left, center and right), so the eye zigzags down the email. Header and footer excluded.",
  check: (parsed) => {
    const counted = countedImages(parsed);
    const sequence = alignmentSequence(parsed, (img) => counted.has(img));
    const zigzags = alignmentZigzags(sequence);
    return zigzags > 0
      ? [
          defect("alignment-zigzag", {
            severity: "minor",
            message: `Alignment changes side ${zigzags} time(s) across three adjacent bands (${sequence.join(", ")}).`,
            locator: "document",
          }),
        ]
      : [];
  },
};

/*
  Owner, calibration round 2: "needs more vertical spacing and section
  padding". The smallest white gap between two text sections that share a
  background.
*/
const tightSectionGap: Rule = {
  id: "tight-section-gap",
  severity: "minor",
  summary:
    "Two adjacent text sections on the same background have under 32px of padding between them (section and block paddings, from inline styles).",
  check: (parsed) => {
    const tight = sectionGaps(parsed).filter(
      (gap) => gap.gapPx < QUALITY_THRESHOLDS.minSectionGapPx,
    );
    return tight.length > 0
      ? [
          defect("tight-section-gap", {
            severity: "minor",
            message: `${tight.length} section gap(s) under ${QUALITY_THRESHOLDS.minSectionGapPx}px (smallest ${Math.min(...tight.map((gap) => gap.gapPx))}px).`,
            locator: locate(tight[0]!.below),
          }),
        ]
      : [];
  },
};

/*
  Owner, calibration round 2: "more heading vs body size contrast".
*/
const weakHeadingContrast: Rule = {
  id: "weak-heading-contrast",
  severity: "minor",
  summary:
    "The largest heading is under 2.5 times the body text size, so the hierarchy reads flat.",
  check: (parsed) => {
    const { headingPx, bodyPx } = headingAndBodySizes(parsed);
    if (headingPx === null || bodyPx === null) return [];
    const ratio = headingPx / bodyPx;
    return ratio < QUALITY_THRESHOLDS.minHeadingToBodyRatio
      ? [
          defect("weak-heading-contrast", {
            severity: "minor",
            message: `The largest heading is ${headingPx}px over ${bodyPx}px body text (${ratio.toFixed(2)}x, want ${QUALITY_THRESHOLDS.minHeadingToBodyRatio}x).`,
            locator: "document",
          }),
        ]
      : [];
  },
};

/*
  Calibration round 3: with the content held fixed, the design that put the
  hero on a color band won 21 of the 23 decided pairs it was in. A hero on
  the email's own background is the plainest opening. Minor: the gap stays
  inside the "same" band for pairs the owner rated alike.
*/
function heroOf(parsed: Parsed): { section: El; surface: string } | null {
  const shape = documentShape(parsed, {
    isSample: isSampleImage,
    isButtonLike,
  });
  const hero = shape.sections[shape.heroIndex];
  const section = findSections(parsed)[shape.heroIndex];
  if (hero === undefined || section === undefined || shape.sections.length < 3)
    return null;
  return { section, surface: hero.surface };
}

const plainHero: Rule = {
  id: "plain-hero",
  severity: "minor",
  summary:
    "The hero sits on the email's own background: no color band or background photo marks the opening. Skipped when flat-color already charges a one-color email.",
  check: (parsed) => {
    const hero = heroOf(parsed);
    if (hero === null || hero.surface !== "base") return [];
    return [
      defect("plain-hero", {
        severity: "minor",
        message:
          "The hero sits on the same background as the body; a brand color band or a background photo would mark the opening.",
        locator: locate(hero.section),
      }),
    ];
  },
};

/*
  Calibration round 3: of the two designs that open on the plain background,
  the owner preferred the full-width hero picture over a split hero with a
  small inset picture in 4 of the 5 pairs where both had a photo. The banded
  design uses the same inset and won, so the inset only counts against a
  plain hero. A one-color email already pays flat-color and plain-hero, and
  a third minor would push it past the "same" band from the banded design
  the owner rated alike, so the rule skips it.
*/
const smallHeroImage: Rule = {
  id: "small-hero-image",
  severity: "minor",
  summary:
    "The hero's picture is a small inset beside the headline (in a column) on the plain background, so the opening has neither a full-width picture nor a color band.",
  check: (parsed) => {
    const hero = heroOf(parsed);
    if (hero === null || hero.surface !== "base" || isFlatColor(parsed))
      return [];
    const counted = countedImages(parsed);
    const pictures = [...counted].filter((image) =>
      ancestors(image).includes(hero.section),
    );
    if (pictures.length === 0) return [];
    const isInset = pictures.every((image) =>
      ancestors(image).some(
        (el) =>
          el.name === "tr" &&
          columnCells(el).length >= 2 &&
          ancestors(el).includes(hero.section),
      ),
    );
    return isInset
      ? [
          defect("small-hero-image", {
            severity: "minor",
            message:
              "The hero picture is a small inset beside the headline on the plain background; a full-width picture or a color band would carry the opening.",
            locator: locate(pictures[0]!),
          }),
        ]
      : [];
  },
};

interface ShapedEdge {
  shape: string;
  top: Rgba;
  bottom: Rgba;
}

const DIVIDER_COLORS = /\/d\/v1\/[a-z]+-(?:down|up)-\d{1,3}-\d{1,2}-([0-9a-f]{6})-([0-9a-f]{6})/i;

/*
  The shaped section dividers in reading order, with the band color above
  and below each edge (the renderer writes both into the picture's URL).
*/
function shapedEdges(parsed: Parsed): ShapedEdge[] {
  const out: ShapedEdge[] = [];
  for (const el of parsed.elements) {
    if (el.name !== "img") continue;
    const src = el.attribs.src ?? "";
    const shape = dividerShapeOf(src);
    const colors = DIVIDER_COLORS.exec(src);
    const top = parseColor(`#${colors?.[1] ?? ""}`);
    const bottom = parseColor(`#${colors?.[2] ?? ""}`);
    if (shape === null || top === null || bottom === null) continue;
    out.push({ shape, top, bottom });
  }
  return out;
}

function isWhite(color: Rgba): boolean {
  return Math.min(color.r, color.g, color.b) >= QUALITY_THRESHOLDS.minWhiteChannel;
}

/*
  Owner, calibration round 3: "the white wavy section should be a color band;
  do not overuse the wavy divider though it feels organic". A pair of shaped
  edges (one into a band, one out of it to the color it came from) frames
  that band. Framing a white band inside a colored email spends the shape on
  the plainest band, and more than one framed band repeats the effect.
*/
const shapedBand: Rule = {
  id: "shaped-band",
  severity: "minor",
  summary:
    "A pair of shaped dividers frames a white band inside a colored email, or more than one band is framed by a shaped pair.",
  check: (parsed) => {
    const edges = shapedEdges(parsed);
    const framed: { outside: Rgba; band: Rgba; shape: string }[] = [];
    for (let index = 0; index + 1 < edges.length; index += 1) {
      const into = edges[index]!;
      const back = edges[index + 1]!;
      if (
        into.shape === back.shape &&
        isSameColor(into.bottom, back.top) &&
        isSameColor(into.top, back.bottom) &&
        !isSameColor(into.top, into.bottom)
      ) {
        framed.push({ outside: into.top, band: into.bottom, shape: into.shape });
        index += 1;
      }
    }
    const out: Defect[] = [];
    const whiteBand = framed.find(
      (pair) => isWhite(pair.band) && !isWhite(pair.outside),
    );
    if (whiteBand !== undefined)
      out.push(
        defect("shaped-band", {
          severity: "minor",
          message: `A shaped ${whiteBand.shape} pair frames a white band inside a ${describeColor(whiteBand.outside)} email; the framed band should carry a color.`,
          locator: "document",
        }),
      );
    if (framed.length > QUALITY_THRESHOLDS.maxFramedBands)
      out.push(
        defect("shaped-band", {
          severity: "minor",
          message: `${framed.length} bands are framed by shaped divider pairs; one framed band keeps the effect special.`,
          locator: "document",
        }),
      );
    return out;
  },
};

/*
  Owner, calibration round 3: "big padding above a heading but the next
  divider sits much closer to the paragraph above it; spacing is
  inconsistent". A plain rule should sit in the middle of the gap it divides.
*/
const unevenRhythm: Rule = {
  id: "uneven-rhythm",
  severity: "minor",
  summary:
    "A plain divider sits much closer to the copy above it than to the heading below it, so the vertical rhythm is inconsistent.",
  check: (parsed) => {
    const uneven = ruleSpacing(parsed).filter(
      ({ abovePx, belowPx }) =>
        belowPx >= QUALITY_THRESHOLDS.maxRuleSpaceRatio * abovePx &&
        belowPx - abovePx >= QUALITY_THRESHOLDS.minRuleSpaceDifferencePx,
    );
    return uneven.length > 0
      ? [
          defect("uneven-rhythm", {
            severity: "minor",
            message: `${uneven.length} divider(s) sit ${uneven[0]!.abovePx}px under the copy above but ${uneven[0]!.belowPx}px over the next heading.`,
            locator: locate(uneven[0]!.rule),
          }),
        ]
      : [];
  },
};

export const RULES: readonly Rule[] = [
  placeholderImage,
  imagePoor,
  noLogo,
  duplicateImages,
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
  dividerSandwich,
  unevenGrid,
  flatColor,
  serifBody,
  noImageShape,
  stackedDividers,
  lowVariety,
  maskOveruse,
  sparseTextRows,
  alignmentZigzag,
  tightSectionGap,
  weakHeadingContrast,
  plainHero,
  smallHeroImage,
  shapedBand,
  unevenRhythm,
];
