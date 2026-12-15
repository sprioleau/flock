import type { ImageFocalPoint, ImageRegions, ImageSafeZone } from "@flock/email-sdk";

/*
  Stored analyses (an asset row, a brand kit source image) as the SDK's
  safe zones, by image address. A row with no analysis, or one missing its
  size, has no safe zone and every crop of it behaves as before.
*/

export interface StoredImageAnalysis {
  url: string;
  regions?: ImageRegions;
  focalPoint?: ImageFocalPoint;
  width?: number;
  height?: number;
  isPhoto?: boolean;
  analysisVersion?: number;
}

export function toImageSafeZone(row: StoredImageAnalysis): ImageSafeZone | undefined {
  if (row.regions === undefined || row.analysisVersion === undefined || row.width === undefined || row.height === undefined) {
    return undefined;
  }
  if (row.width <= 0 || row.height <= 0) return undefined;
  return {
    regions: row.regions,
    width: row.width,
    height: row.height,
    ...(row.focalPoint === undefined ? {} : { focalPoint: row.focalPoint }),
    ...(row.isPhoto === undefined ? {} : { isPhoto: row.isPhoto }),
  };
}

export function buildSafeZoneMap(rows: readonly StoredImageAnalysis[]): Map<string, ImageSafeZone> {
  const safeZones = new Map<string, ImageSafeZone>();
  for (const row of rows) {
    if (safeZones.has(row.url)) continue;
    const safeZone = toImageSafeZone(row);
    if (safeZone !== undefined) safeZones.set(row.url, safeZone);
  }
  return safeZones;
}

/*
  Addresses that have never been analysed, for the lazy request.
*/
export function listUnanalyzedUrls(rows: readonly StoredImageAnalysis[]): string[] {
  return rows.filter((row) => row.analysisVersion === undefined).map((row) => row.url);
}
