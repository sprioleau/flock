/*
  How an image block's properties change around a headline set into its
  picture. Pure, so the two rules that keep type from stacking are tested
  on their own:
  - a headline is always set into the clean art, never into a picture that
    already carries one;
  - any other picture put in the block drops the old picture's headline.
*/

interface HeadlineArtLike {
  artSrc?: unknown;
}

export function headlineArtSource({ src, headlineArt }: { src: string | null; headlineArt?: HeadlineArtLike | null }): string | null {
  const artSrc = headlineArt?.artSrc;
  return typeof artSrc === "string" && artSrc.length > 0 ? artSrc : src;
}

export function withNewPicture({
  properties,
  src,
  alt,
  headlineArt,
}: {
  properties: Record<string, unknown>;
  src: string;
  alt: string;
  headlineArt?: Record<string, unknown>;
}): Record<string, unknown> {
  const rest = Object.fromEntries(Object.entries(properties).filter(([key]) => key !== "headlineArt"));
  return { ...rest, src, alt, ...(headlineArt === undefined ? {} : { headlineArt }) };
}
