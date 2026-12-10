import {
  formatCssColor,
  getContrastRatio,
  getPerceptualLightness,
  invertLightness,
  parseCssColor,
  type RgbaColor,
} from "./color";
import type { DarkModeBehavior } from "./clients";

/*
  Recolours a rendered email the way an inbox's dark mode does. It walks the
  real rendered DOM (an iframe holding the exported HTML) and reads computed
  colours, so <style> rules, inline styles and bgcolor attributes all count,
  exactly as they do for the inbox. Images are never touched: no major client
  inverts photos.
*/

/*
  A background at or above this perceptual lightness reads as "light" to a
  partial-invert client and gets darkened. Mid tones (brand buttons, coloured
  bands) are left alone, which is what Gmail Android and Outlook.com do.
*/
const PARTIAL_LIGHT_BACKGROUND_THRESHOLD = 0.7;
/*
  Text whose contrast on its new background falls below this is flipped.
*/
const PARTIAL_TEXT_MIN_CONTRAST = 3;

/*
  Lightness ranges the flips land in. White becomes about #1e1e1e under a
  partial invert (Outlook's dark canvas) and near black under a full invert
  (Gmail iPhone). Text never lands on pure white.
*/
const PARTIAL_BACKGROUND_RANGE = { floor: 0.22, ceiling: 0.8 };
const FULL_BACKGROUND_RANGE = { floor: 0.13, ceiling: 0.95 };
const TEXT_RANGE = { floor: 0.15, ceiling: 0.93 };

const WHITE: RgbaColor = { r: 255, g: 255, b: 255, a: 1 };
const BORDER_SIDES = ["top", "right", "bottom", "left"] as const;
const DARK_SCHEME_MEDIA_PATTERN = /@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi;

export function hasAuthoredDarkStyles(html: string): boolean {
  DARK_SCHEME_MEDIA_PATTERN.lastIndex = 0;
  return DARK_SCHEME_MEDIA_PATTERN.test(html);
}

/*
  Apple Mail applies an email's own prefers-color-scheme: dark rules. The
  preview iframe follows the app's theme, not the inbox's, so those rules are
  switched on unconditionally instead.
*/
export function enableAuthoredDarkStyles(html: string): string {
  return html.replace(DARK_SCHEME_MEDIA_PATTERN, "@media all");
}

const LIGHT_SCHEME_PIN = "<style>:root{color-scheme:light only !important;}</style>";

/*
  Every other frame shows the email as designed (or as an inbox that ignores
  authored dark rules recolours it). The preview iframe would otherwise follow
  the viewer's own system theme, so a Mac set to dark would flip a light
  preview. The dark rules are switched off and the page is pinned to light.
*/
export function disableAuthoredDarkStyles(html: string): string {
  const withoutDarkRules = html.replace(DARK_SCHEME_MEDIA_PATTERN, "@media not all");
  return withoutDarkRules.includes("</head>")
    ? withoutDarkRules.replace("</head>", `${LIGHT_SCHEME_PIN}</head>`)
    : `${LIGHT_SCHEME_PIN}${withoutDarkRules}`;
}

interface PlannedElement {
  element: HTMLElement;
  originalBackground: RgbaColor | null;
  nextBackground: RgbaColor | null;
  nextText: RgbaColor | null;
  nextBorders: Partial<Record<(typeof BORDER_SIDES)[number], RgbaColor>>;
}

function getOwnBackground(element: HTMLElement, style: CSSStyleDeclaration): RgbaColor | null {
  const computed = parseCssColor(style.backgroundColor);
  if (computed !== null && computed.a > 0) {
    return computed;
  }
  /*
    Browsers map bgcolor into the computed background; jsdom does not, and
    some renderers keep bgcolor alongside a transparent style. Read both.
  */
  const attribute = parseCssColor(element.getAttribute("bgcolor"));
  return attribute !== null && attribute.a > 0 ? attribute : null;
}

export function transformBackground(color: RgbaColor, behavior: DarkModeBehavior): RgbaColor | null {
  if (behavior === "full-invert") {
    return invertLightness({ color, ...FULL_BACKGROUND_RANGE });
  }
  if (behavior === "partial-invert") {
    return getPerceptualLightness(color) >= PARTIAL_LIGHT_BACKGROUND_THRESHOLD
      ? invertLightness({ color, ...PARTIAL_BACKGROUND_RANGE })
      : null;
  }
  return null;
}

export function transformText({
  color,
  background,
  behavior,
}: {
  color: RgbaColor;
  background: RgbaColor;
  behavior: DarkModeBehavior;
}): RgbaColor | null {
  if (behavior === "full-invert") {
    return invertLightness({ color, ...TEXT_RANGE });
  }
  if (behavior === "partial-invert") {
    const isReadable = getContrastRatio(color, background) >= PARTIAL_TEXT_MIN_CONTRAST;
    if (isReadable) {
      return null;
    }
    const flipped = invertLightness({ color, ...TEXT_RANGE });
    return getContrastRatio(flipped, background) > getContrastRatio(color, background)
      ? flipped
      : null;
  }
  return null;
}

/*
  Plans every change first, then writes them. Writing as it walked would
  change what later elements inherit and compound the flips.
*/
export function applyDarkModeSimulation(document: Document, behavior: DarkModeBehavior): void {
  if (behavior === "authored-only") {
    return;
  }
  const view = document.defaultView;
  if (view === null) {
    return;
  }
  const root = document.documentElement;
  const elements = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))].filter(
    (element) => element.tagName !== "IMG" && element.namespaceURI === root.namespaceURI,
  );
  const nextEffectiveBackground = new Map<Element, RgbaColor>();
  const plans: PlannedElement[] = [];

  for (const element of elements) {
    const style = view.getComputedStyle(element);
    const parentBackground =
      element.parentElement === null
        ? null
        : (nextEffectiveBackground.get(element.parentElement) ?? null);
    const ownBackground = getOwnBackground(element, style);
    /*
      The inbox paints a white canvas behind an email that sets none; dark
      mode paints that canvas dark too.
    */
    const originalBackground =
      ownBackground ?? (element === root ? WHITE : null);
    const nextBackground =
      originalBackground === null ? null : transformBackground(originalBackground, behavior);
    const effectiveBackground =
      nextBackground ?? originalBackground ?? parentBackground ?? WHITE;
    nextEffectiveBackground.set(element, effectiveBackground);

    const textColor = parseCssColor(style.color);
    const nextText =
      textColor === null
        ? null
        : transformText({ color: textColor, background: effectiveBackground, behavior });

    const nextBorders: PlannedElement["nextBorders"] = {};
    for (const side of BORDER_SIDES) {
      const width = Number.parseFloat(style.getPropertyValue(`border-${side}-width`));
      const borderColor = parseCssColor(style.getPropertyValue(`border-${side}-color`));
      if (width > 0 && borderColor !== null && borderColor.a > 0) {
        const nextBorder = transformBackground(borderColor, behavior);
        if (nextBorder !== null) {
          nextBorders[side] = nextBorder;
        }
      }
    }

    plans.push({ element, originalBackground, nextBackground, nextText, nextBorders });
  }

  for (const plan of plans) {
    if (plan.nextBackground !== null) {
      plan.element.style.setProperty(
        "background-color",
        formatCssColor(plan.nextBackground),
        "important",
      );
      if (plan.element.hasAttribute("bgcolor")) {
        plan.element.setAttribute("bgcolor", formatCssColor(plan.nextBackground));
      }
    }
    if (plan.nextText !== null) {
      plan.element.style.setProperty("color", formatCssColor(plan.nextText), "important");
    }
    for (const [side, color] of Object.entries(plan.nextBorders)) {
      plan.element.style.setProperty(`border-${side}-color`, formatCssColor(color), "important");
    }
  }
}
