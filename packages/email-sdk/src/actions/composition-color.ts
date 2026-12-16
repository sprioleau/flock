import {
  isChromaticColor,
  isNearWhiteColor,
  pickAccentColor,
  pickPanelColor,
  resolveAccentBandColors,
  resolveSurfacePalette,
} from "../render/surface";
import type { SectionBlock } from "../schema/blocks";
import type { GlobalStyles } from "../schema/globals";
import { getSectionTemplate } from "../sections/catalog";

/*
  COMPOSITION RULE 7: COLOR. A draft on a neutral ground from a brand with a
  real color carries at least one colored band.

  The owner's read of a batch of generated emails: white page after white
  page, with the brand's color only in the buttons. So when the composed
  draft sits on a neutral ground and has no band yet, one section is set on
  a band of the ACCENT (the lead photo's dominant color when the host
  measured one, otherwise the brand color the theme carries).

  The band stays inside the content column. A full-bleed band (the outer
  canvas painted to match) was tried and dropped: the shaped dividers that
  mark a band's seams are drawn inside the column, so a bleeding band left a
  notch of canvas beside every slant, and painting the canvas on every
  section instead would stop the email background setting from working.

  Which section: a quote first (a pull quote, a testimonial), then a closing
  call to action or numbers, then a row of points. Never the lead, a header
  or footer, or a section already painted with a photo. A quote or a closing
  action takes the accent itself when the ground's own color reads on it
  (the page turned inside out); anything else takes a tint of it.

  Text stays readable by construction: the band keeps its surface role, and
  the renderer re-resolves every text, link and button color against the
  section's background (render/surface). The colors are section overrides,
  which applying a theme strips, so after a theme change the band falls
  back to its role and follows the new theme.

  A ground that is itself a color (a brand whose page is green) is already
  colorful and is left alone, as is a wholly neutral brand: a grey band is
  not color.
*/

export interface ColorBandSection {
  templateId?: string;
  properties: SectionBlock["properties"];
}

/*
  Where the band goes, best first.
*/
export const COLOR_BAND_TEMPLATE_PREFERENCE = [
  "quote-band",
  "testimonial",
  "quote-portrait",
  "testimonial-columns",
  "cta",
  "stats",
  "offer",
  "image-trio",
  "feature-columns",
  "feature-list",
  "image-rows",
  "article",
] as const;

/*
  The sections that may take the solid accent rather than a tint: short,
  centred moments that read well turned inside out.
*/
const SOLID_BAND_TEMPLATE_IDS: ReadonlySet<string> = new Set([
  "quote-band",
  "testimonial",
  "quote-portrait",
  "cta",
]);

function isBandSurface(surface: SectionBlock["properties"]["surface"]): boolean {
  return surface === "band" || surface === "inverse";
}

function getCategory(section: ColorBandSection): string {
  return section.templateId === undefined ? "content" : (getSectionTemplate(section.templateId)?.category ?? "content");
}

/*
  The index of the section a band suits best, by COLOR_BAND_TEMPLATE_PREFERENCE:
  never the lead, a header or footer, a section with a photo or a color of
  its own, or a neighbour of a section that is already a band (rule 4).
*/
function pickBandIndex(sections: ColorBandSection[]): number | undefined {
  const leadIndex = sections.findIndex((section) => {
    const category = getCategory(section);
    return category !== "header" && category !== "footer";
  });
  const isBandAt = (index: number): boolean => {
    const section = sections[index];
    return section !== undefined && isBandSurface(section.properties.surface);
  };
  const candidateIndexes = sections.flatMap((section, index) => {
    const category = getCategory(section);
    const isEligible =
      index !== leadIndex &&
      category !== "header" &&
      category !== "footer" &&
      !isBandSurface(section.properties.surface) &&
      !isBandAt(index - 1) &&
      !isBandAt(index + 1) &&
      section.properties.backgroundImageUrl === undefined &&
      section.properties.innerBackgroundColor === undefined;
    return isEligible ? [index] : [];
  });
  const rank = (index: number): number => {
    const templateId = sections[index]!.templateId;
    const position = COLOR_BAND_TEMPLATE_PREFERENCE.findIndex((preferred) => preferred === templateId);
    return position === -1 ? Number.POSITIVE_INFINITY : position;
  };
  return candidateIndexes
    .filter((index) => Number.isFinite(rank(index)))
    .sort((first, second) => rank(first) - rank(second))[0];
}

/*
  Whether a draft already has a band below its lead. A lead on a color
  panel (hero-arch) does not count: it opens the email, and a quote further
  down still takes its own band (two at most, never in a row, rule 4).
*/
function getHasBodyBand(sections: ColorBandSection[]): boolean {
  const leadIndex = sections.findIndex((section) => {
    const category = getCategory(section);
    return category !== "header" && category !== "footer";
  });
  return sections.some((section, index) => index !== leadIndex && isBandSurface(section.properties.surface));
}

export function applyColorBand({
  sections,
  globals,
  imageColors,
}: {
  sections: ColorBandSection[];
  globals: GlobalStyles | undefined;
  imageColors?: readonly string[];
}): ColorBandSection[] {
  const accent = pickAccentColor({ globals, ...(imageColors === undefined ? {} : { imageColors }) });
  const { ground } = resolveSurfacePalette(globals);
  if (accent === undefined || isChromaticColor(ground)) {
    return sections;
  }
  if (getHasBodyBand(sections)) {
    return sections;
  }
  const chosenIndex = pickBandIndex(sections);
  if (chosenIndex === undefined) {
    return sections;
  }
  const chosen = sections[chosenIndex]!;
  const { tint, solid } = resolveAccentBandColors({ globals, accent });
  const isSolid = solid !== undefined && SOLID_BAND_TEMPLATE_IDS.has(chosen.templateId ?? "");
  const color = isSolid ? solid : tint;
  if (color === undefined) {
    return sections;
  }
  return sections.map((section, index) =>
    index === chosenIndex
      ? {
          ...section,
          properties: {
            ...section.properties,
            surface: isSolid ? "inverse" : "band",
            innerBackgroundColor: color,
          },
        }
      : section,
  );
}

/*
  EVERY DRAFT OF A SET CARRIES A BAND. Owner, round 3: the drafts that won
  had a color band; a sibling that loses the panel lead to the variety rule
  (rule 5) was left one flat color. So in a set of two or more, a draft
  with no band at all gets one on the section rule 7 would pick:
  - on a page that is itself a color, a palette color that stands apart
    from the page (the panel's color, pickPanelColor);
  - on a light page from a brand with no real color, the theme's own
    roles: the brand ink turned inside out for a quote or a closing call
    to action, the theme's band tint for anything else.
  (A light page from a brand with a real color already got its band from
  rule 7.) The band limit of rule 4 holds: this adds one band to a draft
  that has none.
*/
export function ensureSetBand({
  sections,
  globals,
  paletteColors = [],
  imageColors = [],
}: {
  sections: ColorBandSection[];
  globals: GlobalStyles | undefined;
  paletteColors?: readonly string[];
  imageColors?: readonly string[];
}): ColorBandSection[] {
  const palette = resolveSurfacePalette(globals);
  const hasBand = sections.some(
    (section) =>
      isBandSurface(section.properties.surface) ||
      (section.properties.innerBackgroundColor !== undefined &&
        section.properties.innerBackgroundColor.toLowerCase() !== palette.ground),
  );
  if (hasBand) {
    return sections;
  }
  const chosenIndex = pickBandIndex(sections);
  if (chosenIndex === undefined) {
    return sections;
  }
  const chosen = sections[chosenIndex]!;
  let properties: SectionBlock["properties"];
  if (!isNearWhiteColor(palette.ground)) {
    const brandColors = [globals?.buttonBackgroundColor, globals?.linkTextColor, globals?.heading1TextColor].filter(
      (color): color is string => color !== undefined,
    );
    const color = pickPanelColor({ ground: palette.ground, candidates: [...imageColors, ...paletteColors, ...brandColors] });
    if (color === undefined) {
      return sections;
    }
    properties = { ...chosen.properties, surface: "band", innerBackgroundColor: color };
  } else {
    properties = {
      ...chosen.properties,
      surface: SOLID_BAND_TEMPLATE_IDS.has(chosen.templateId ?? "") ? "inverse" : "band",
    };
  }
  return sections.map((section, index) => (index === chosenIndex ? { ...section, properties } : section));
}

/*
  A PANEL ON A COLORED PAGE IS A BRAND COLOR. Owner, batch 04 (Starbucks C):
  "the white wavy section should be a color band, another shade of green
  matching the matcha in the photo or another brand color". On a page that
  is itself a color, the inverse surface (the page turned inside out) comes
  out white, so the arch panel read as a white hole between two waves.

  A band or inverse section that would paint near-white on a ground that is
  not white takes a color instead: the lead photo's colors first, then the
  brand palette, then the theme's own brand colors, the first that stands
  apart from the ground; failing all of them, a shade of the ground. Its
  type is re-resolved against the new color by the renderer, as for every
  band (render/surface).
*/
export function colorPalePanels({
  sections,
  globals,
  paletteColors = [],
  imageColors = [],
}: {
  sections: ColorBandSection[];
  globals: GlobalStyles | undefined;
  paletteColors?: readonly string[];
  imageColors?: readonly string[];
}): ColorBandSection[] {
  const palette = resolveSurfacePalette(globals);
  if (isNearWhiteColor(palette.ground)) {
    return sections;
  }
  const brandColors = [globals?.buttonBackgroundColor, globals?.linkTextColor, globals?.heading1TextColor].filter(
    (color): color is string => color !== undefined,
  );
  const panelColor = pickPanelColor({
    ground: palette.ground,
    candidates: [...imageColors, ...paletteColors, ...brandColors],
  });
  if (panelColor === undefined) {
    return sections;
  }
  return sections.map((section) => {
    const { surface, innerBackgroundColor, backgroundImageUrl } = section.properties;
    if (!isBandSurface(surface) || backgroundImageUrl !== undefined) {
      return section;
    }
    const fill = innerBackgroundColor ?? palette[surface === "band" ? "band" : "inverse"];
    if (!isNearWhiteColor(fill)) {
      return section;
    }
    return { ...section, properties: { ...section.properties, innerBackgroundColor: panelColor } };
  });
}
