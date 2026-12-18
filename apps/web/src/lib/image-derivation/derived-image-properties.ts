/*
  How an image block's properties change around an image made from another
  one (type set into art, a crop, a recolor). The image's `derivedFrom`
  records the source and the tool's settings, so the same tool can run
  again from the source instead of on its own output. Two rules:
  - a tool re-runs from the source it recorded, never from its own result;
  - any other picture put in the block drops the old derivation.
*/

interface DerivedFromLike {
  src?: unknown;
  tool?: unknown;
}

export function derivationSource({
  src,
  derivedFrom,
  tool,
}: {
  src: string | null;
  derivedFrom?: DerivedFromLike | null;
  tool: string;
}): string | null {
  const source = derivedFrom?.tool === tool ? derivedFrom.src : undefined;
  return typeof source === "string" && source.length > 0 ? source : src;
}

export function withNewPicture({
  properties,
  src,
  alt,
  derivedFrom,
}: {
  properties: Record<string, unknown>;
  src: string;
  alt: string;
  derivedFrom?: { src: string; tool: string; params: Record<string, string | number | boolean> };
}): Record<string, unknown> {
  const rest = Object.fromEntries(Object.entries(properties).filter(([key]) => key !== "derivedFrom"));
  return { ...rest, src, alt, ...(derivedFrom === undefined ? {} : { derivedFrom }) };
}
