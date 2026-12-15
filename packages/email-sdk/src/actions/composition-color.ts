import {
  isChromaticColor,
  pickAccentColor,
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
  if (sections.some((section) => isBandSurface(section.properties.surface))) {
    return sections;
  }
  const leadIndex = sections.findIndex((section) => {
    const category = getCategory(section);
    return category !== "header" && category !== "footer";
  });
  const candidateIndexes = sections.flatMap((section, index) => {
    const category = getCategory(section);
    const isEligible =
      index !== leadIndex &&
      category !== "header" &&
      category !== "footer" &&
      section.properties.backgroundImageUrl === undefined &&
      section.properties.innerBackgroundColor === undefined;
    return isEligible ? [index] : [];
  });
  const rank = (index: number): number => {
    const templateId = sections[index]!.templateId;
    const position = COLOR_BAND_TEMPLATE_PREFERENCE.findIndex((preferred) => preferred === templateId);
    return position === -1 ? Number.POSITIVE_INFINITY : position;
  };
  const chosenIndex = candidateIndexes
    .filter((index) => Number.isFinite(rank(index)))
    .sort((first, second) => rank(first) - rank(second))[0];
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
