/*
  The images an Image node can pick from: the brand's own pictures first
  (logo, social card, the photos pulled from its site), then everything in
  the person's library. One list, no repeats, each with what a person needs
  to choose quickly: a name with its extension, and size when known.
*/

export type ImageLibraryItem = {
  key: string;
  url: string;
  name: string;
  group: "brand" | "library";
  assetId?: string;
  width?: number;
  height?: number;
  sizeBytes?: number;
};

type BrandKitImages = {
  name: string;
  logoUrl?: string;
  socialImageUrl?: string;
  sourceImages?: { url: string; alt?: string; width?: number; height?: number }[];
};

type LibraryAsset = {
  _id: string;
  url: string;
  name: string;
  mimeType?: string;
  sizeBytes?: number;
};

export function fileNameFromUrl(url: string): string {
  try {
    const lastSegment = new URL(url).pathname.split("/").filter(Boolean).pop();
    return lastSegment === undefined ? url : decodeURIComponent(lastSegment);
  } catch {
    return url;
  }
}

/*
  "winter-hero-banner.png" → { stem: "winter-hero-banner", extension: ".png" }.
  A name with no extension keeps an empty one.
*/
export function splitFileName(name: string): { stem: string; extension: string } {
  const dotIndex = name.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === name.length - 1) {
    return { stem: name, extension: "" };
  }
  return { stem: name.slice(0, dotIndex), extension: name.slice(dotIndex) };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function buildImageLibraryItems({
  brandKit,
  assets,
}: {
  brandKit: BrandKitImages | null | undefined;
  assets: LibraryAsset[] | undefined;
}): ImageLibraryItem[] {
  const items: ImageLibraryItem[] = [];
  const seenUrls = new Set<string>();
  function add(item: ImageLibraryItem) {
    if (seenUrls.has(item.url)) {
      return;
    }
    seenUrls.add(item.url);
    items.push(item);
  }
  if (brandKit !== null && brandKit !== undefined) {
    if (brandKit.logoUrl !== undefined) {
      add({ key: `brand-logo`, url: brandKit.logoUrl, name: fileNameFromUrl(brandKit.logoUrl), group: "brand" });
    }
    if (brandKit.socialImageUrl !== undefined) {
      add({ key: `brand-social`, url: brandKit.socialImageUrl, name: fileNameFromUrl(brandKit.socialImageUrl), group: "brand" });
    }
    (brandKit.sourceImages ?? []).forEach((image, index) => {
      add({
        key: `brand-source-${index}`,
        url: image.url,
        name: fileNameFromUrl(image.url),
        group: "brand",
        ...(image.width === undefined ? {} : { width: image.width }),
        ...(image.height === undefined ? {} : { height: image.height }),
      });
    });
  }
  for (const asset of assets ?? []) {
    if (asset.mimeType !== undefined && !asset.mimeType.startsWith("image/")) {
      continue;
    }
    add({
      key: `asset-${asset._id}`,
      url: asset.url,
      name: asset.name,
      group: "library",
      assetId: asset._id,
      ...(asset.sizeBytes === undefined ? {} : { sizeBytes: asset.sizeBytes }),
    });
  }
  return items;
}
