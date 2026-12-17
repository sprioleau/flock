import { colorDistance } from "@/lib/image-regions/image-palette";
import type { ImageTraits } from "./measure-image-traits";

/*
  A brand's image build, summed up from the measured traits of the images
  in its past campaigns, as an "## Image Build" section for image-style.md.

  The section's "Directions:" line is written as an instruction an image
  model can follow ("flat 2–4 color fills; cut-out single subjects on a
  solid #f4c6d0 background"). buildBrandedImagePrompt reads that one line
  into every generated image's prompt, so it must stay a single line.

  A direction is only stated when at least two images, and at least half of
  them, show it. Plain color fills (spacers, bands) are not imagery and are
  left out.
*/

export const IMAGE_BUILD_HEADING = "## Image Build";
const DIRECTIONS_PREFIX = "Directions:";
const MIN_SUPPORT = 2;
const SAME_BACKGROUND_DISTANCE = 12;
/*
  A picture three times as wide as tall (or tall) is a wordmark, a store
  badge, a row of logos or a banner strip, not the brand's imagery.
*/
const MIN_STRIP_ASPECT = 3;
/*
  A wide image that spans the email: the hero. Source pixels, so a 600px
  slot filled at 2x is 1200.
*/
const MIN_HERO_WIDTH = 560;
const MIN_HERO_ASPECT = 1.2;

function isStrip(image: ImageTraits): boolean {
  const aspect = image.width / Math.max(1, image.height);
  return aspect >= MIN_STRIP_ASPECT || aspect <= 1 / MIN_STRIP_ASPECT;
}

function isHero(image: ImageTraits): boolean {
  return image.width >= MIN_HERO_WIDTH && image.width / Math.max(1, image.height) >= MIN_HERO_ASPECT;
}

export interface ImageBuildSummary {
  markdown: string;
  directions: string;
  measuredCount: number;
}

function isMajority(count: number, total: number): boolean {
  return count >= MIN_SUPPORT && count * 2 >= total;
}

function countWhere<Item>(items: readonly Item[], predicate: (item: Item) => boolean): number {
  return items.filter(predicate).length;
}

/*
  The background color most cut-outs share: nearly equal colors (JPEG
  shifts, a shade apart) count as one.
*/
function mostCommonBackground(images: readonly ImageTraits[]): string | null {
  const clusters: Array<{ hex: string; count: number }> = [];
  for (const image of images) {
    if (image.backgroundHex === null) {
      continue;
    }
    const near = clusters.find((cluster) => colorDistance(cluster.hex, image.backgroundHex!) < SAME_BACKGROUND_DISTANCE);
    if (near === undefined) {
      clusters.push({ hex: image.backgroundHex, count: 1 });
    } else {
      near.count += 1;
    }
  }
  const [top] = clusters.sort((a, b) => b.count - a.count);
  return top === undefined ? null : top.hex;
}

function colorSpan(images: readonly ImageTraits[]): string {
  const counts = images.map((image) => Math.max(2, image.colorCount));
  const low = Math.min(...counts);
  const high = Math.max(...counts);
  return low === high ? `${low}` : `${low}–${high}`;
}

function colorRange(images: readonly ImageTraits[]): string {
  const span = colorSpan(images);
  return span.includes("–") ? `${span} color` : `${span}-color`;
}

export function summarizeImageTraits({
  images,
  campaignCount,
}: {
  images: readonly ImageTraits[];
  campaignCount: number;
}): ImageBuildSummary | null {
  const usable = images.filter((image) => image.framing !== "plain" && !isStrip(image));
  const total = usable.length;
  if (total < MIN_SUPPORT) {
    return null;
  }

  const flat = usable.filter((image) => image.rendering === "flat-graphic");
  const renderCount = countWhere(usable, (image) => image.rendering === "smooth-render");
  const photoCount = countWhere(usable, (image) => image.rendering === "photo");
  const solid = usable.filter((image) => image.framing === "cut-out-solid");
  const transparentCount = countWhere(usable, (image) => image.framing === "cut-out-transparent");
  const fullBleedCount = countWhere(usable, (image) => image.framing === "full-bleed");
  const cutOutCount = solid.length + transparentCount;
  const counted = usable.filter((image) => image.subjectCount !== null && image.subjectCount > 0);
  const singleCount = countWhere(counted, (image) => image.subjectCount === 1);
  const related = usable.filter((image) => image.subjectBackgroundRelation !== null);
  const tonalCount = countWhere(related, (image) => image.subjectBackgroundRelation === "tonal");
  const contrastingCount = countWhere(related, (image) => image.subjectBackgroundRelation === "contrasting");
  const mixedCount = related.length - tonalCount - contrastingCount;
  const textCount = countWhere(usable, (image) => image.hasLikelyText);
  const largeTypeCount = countWhere(usable, (image) => image.hasLargeType);
  const background = mostCommonBackground(solid);
  const heroes = usable.filter(isHero);
  const typedHeroes = heroes.filter((image) => image.hasLargeType);
  const sides = (["left", "right"] as const).map((side) => ({ side, count: countWhere(typedHeroes, (image) => image.typeSide === side) }));
  const heroSide = sides.find(({ count }) => isMajority(count, typedHeroes.length)) ?? null;

  const directions: string[] = [];
  if (isMajority(flat.length, total)) {
    directions.push(`flat ${colorRange(flat)} fills, no photographic texture`);
  } else if (isMajority(photoCount, total)) {
    directions.push("photography");
  } else if (isMajority(renderCount, total)) {
    directions.push("smooth soft-shaded renders (a 3D look), no grainy photographic texture");
  }

  if (isMajority(cutOutCount, total)) {
    const subjects = isMajority(singleCount, counted.length) ? "cut-out single subjects" : "cut-out subjects";
    directions.push(
      isMajority(solid.length, cutOutCount) && background !== null
        ? `${subjects} on a solid ${background} background`
        : `${subjects} with no background of their own, set on the email's color`,
    );
  } else if (isMajority(fullBleedCount, total)) {
    directions.push("full-bleed scenes that fill the frame edge to edge");
  }

  if (isMajority(tonalCount, related.length)) {
    directions.push("the subject styled in the background's own color (tonal, e.g. wardrobe matching the backdrop)");
  } else if (isMajority(contrastingCount, related.length)) {
    directions.push("the subject in a color that stands out against the background");
  }

  if (isMajority(typedHeroes.length, heroes.length)) {
    directions.push(
      heroSide === null
        ? "hero art with a large headline set into the picture"
        : `hero art with a large headline set into the picture on the ${heroSide.side} half, the art on the ${heroSide.side === "left" ? "right" : "left"} half`,
    );
  } else if (isMajority(textCount, total)) {
    directions.push(
      isMajority(largeTypeCount, total) ? "a clean flat area left for large headline type" : "a clean flat area left for a line of type",
    );
  }

  if (photoCount === 0 && !directions.includes("photography")) {
    directions.push("no photography");
  }

  if (directions.length === 0) {
    return null;
  }
  const directionsLine = directions.join("; ");

  const lines = [
    IMAGE_BUILD_HEADING,
    "",
    `Measured from the pixels of ${total} image${total === 1 ? "" : "s"} in ${campaignCount} campaign${campaignCount === 1 ? "" : "s"} (plain color fills, logos, badges and banner strips left out). Type in the image and 3D vs studio photo is a heuristic; check both against the screenshots.`,
    "",
    `${DIRECTIONS_PREFIX} ${directionsLine}.`,
    "",
    `- Rendering: flat color fills in ${flat.length} of ${total} images${flat.length > 0 ? ` (${colorSpan(flat)} colors each)` : ""}, smooth soft-shaded renders in ${renderCount}, photographs in ${photoCount}.`,
    `- Framing: cut-out on a solid color in ${solid.length} of ${total}${background === null ? "" : ` (${background} most often)`}, transparent cut-out in ${transparentCount}, full-bleed in ${fullBleedCount}.`,
    counted.length > 0 ? `- Subjects (on cut-outs): one subject in ${singleCount} of ${counted.length}, several in ${counted.length - singleCount}.` : null,
    related.length > 0
      ? `- Subject vs background: tonal in ${tonalCount} of ${related.length}, contrasting in ${contrastingCount}, mixed in ${mixedCount}.`
      : null,
    `- Type in the image (heuristic): likely in ${textCount} of ${total}, large in ${largeTypeCount}.`,
    heroes.length > 0
      ? `- Heroes (wide images): large type set in ${typedHeroes.length} of ${heroes.length}${heroSide === null ? "" : `, on the ${heroSide.side} half in ${heroSide.count}`}.`
      : null,
  ].filter((line) => line !== null);

  return { markdown: lines.join("\n"), directions: directionsLine, measuredCount: total };
}

/*
  The Directions line of an image-style doc's "## Image Build" section, or
  null when the doc has none.
*/
export function extractImageBuildDirections(markdown: string): string | null {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.trim() === IMAGE_BUILD_HEADING);
  if (start === -1) {
    return null;
  }
  for (const line of lines.slice(start + 1)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("## ")) {
      return null;
    }
    if (trimmed.startsWith(DIRECTIONS_PREFIX)) {
      const directions = trimmed.slice(DIRECTIONS_PREFIX.length).trim();
      return directions.length > 0 ? directions : null;
    }
  }
  return null;
}
