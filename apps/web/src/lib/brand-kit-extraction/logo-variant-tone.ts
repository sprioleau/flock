/*
  Fill in which background each logo variant was drawn for.

  The page's markup says so for inline SVGs and for files named "white" or
  "dark", but a plain `<img src="logo.svg">` says nothing: the cream logo of
  a dark site header looks like any other logo until its file is read. The
  tone matters later, when a draft puts the logo on a band and must not drop
  a cream logo onto white. SVG files are small, so the scan reads each one
  whose tone is unknown and classifies its fills with the same rule inline
  SVGs use. Rasters are left unknown (no decoder on the scan path).
*/

import type { BrandLogoVariant } from "@/lib/brand-kit";
import { fetchTextResource } from "./fetch-page";
import { readSvgBackground } from "./extract-site-identity";

const SVG_TONE_TIMEOUT_MS = 3_000;
const SVG_TONE_MAX_BYTES = 200_000;

export type FetchSvgText = (url: string) => Promise<string | null>;

function defaultFetchSvgText(url: string): Promise<string | null> {
  return fetchTextResource({ url, timeoutMs: SVG_TONE_TIMEOUT_MS, maxBytes: SVG_TONE_MAX_BYTES });
}

function isSvgFileUrl(url: string): boolean {
  return !url.startsWith("data:") && url.split(/[?#]/)[0].toLowerCase().endsWith(".svg");
}

export async function addLogoVariantTones({
  variants,
  fetchSvgText = defaultFetchSvgText,
}: {
  variants: BrandLogoVariant[];
  fetchSvgText?: FetchSvgText;
}): Promise<BrandLogoVariant[]> {
  return Promise.all(
    variants.map(async (variant): Promise<BrandLogoVariant> => {
      if (variant.background !== undefined || !isSvgFileUrl(variant.url)) {
        return variant;
      }
      try {
        const markup = await fetchSvgText(variant.url);
        const background = markup === null ? null : readSvgBackground({ svgMarkup: markup, contextTags: [] });
        return background === null ? variant : { ...variant, background };
      } catch {
        return variant;
      }
    }),
  );
}
