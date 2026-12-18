import { DomUtils } from "htmlparser2";
import { findClippedRegion, type ImageSafeZone, type KeepRegionKind, type MaskCorners } from "@flock/email-sdk";
import { parseHtml, parseStyle, pxOf, type El } from "./html";

/*
  MASK CLIPS: how many shaped or cropped images in a batch cut text, a face
  or a logo out of their picture.

  Rendered HTML does not say what is in a picture, so this check reads the
  safe zones from a SIDECAR next to each email: `<name>.regions.json`
  beside `<name>.html`, shaped like

    { "images": { "<img src>": { "width": 1600, "height": 900,
      "regions": { "text": [], "faces": [], "logo": [], "subject": [] } } } }

  (the stored analyses, keyed by the src as it appears in the HTML). An
  email with no sidecar, or an image missing from it, is not checked.

  The crop is read back from the <img>'s inline style exactly as the
  renderer writes it: `aspect-ratio` and `object-fit: cover` give the crop
  proportion, `object-position` percentages where the window sits, and
  `border-radius` (50% for a circle, px radii at the `width` attribute
  otherwise) the mask. An image with neither shows whole and cannot clip.
*/

export interface MaskClip {
  src: string;
  region: KeepRegionKind;
}

export interface MaskClipReport {
  /*
    Images with a known safe zone and a mask or crop.
  */
  checkedCount: number;
  clips: MaskClip[];
}

export interface SafeZoneSidecar {
  images: Record<string, ImageSafeZone>;
}

const DEFAULT_DISPLAY_WIDTH = 600;

export function parseSafeZoneSidecar(json: string): Map<string, ImageSafeZone> {
  const parsed = JSON.parse(json) as Partial<SafeZoneSidecar>;
  const safeZones = new Map<string, ImageSafeZone>();
  for (const [src, zone] of Object.entries(parsed.images ?? {})) {
    if (zone !== null && typeof zone === "object" && zone.width > 0 && zone.height > 0 && zone.regions !== undefined) {
      safeZones.set(src, {
        ...zone,
        regions: {
          text: zone.regions.text ?? [],
          faces: zone.regions.faces ?? [],
          logo: zone.regions.logo ?? [],
          subject: zone.regions.subject ?? [],
        },
      });
    }
  }
  return safeZones;
}

function parseAspectRatio(value: string | undefined): number | null {
  if (value === undefined) return null;
  const parts = value.split("/").map((part) => Number(part.trim()));
  if (parts.length === 2 && parts[0]! > 0 && parts[1]! > 0) return parts[0]! / parts[1]!;
  return parts.length === 1 && parts[0]! > 0 ? parts[0]! : null;
}

function parsePercent(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (value === "left" || value === "top") return 0;
  if (value === "right" || value === "bottom") return 1;
  if (value === "center") return 0.5;
  const match = /^(-?[\d.]+)%$/.exec(value);
  return match === null ? fallback : Number(match[1]) / 100;
}

/*
  The four corners as written in border-radius, in window units.
*/
function parseCorners({
  borderRadius,
  windowWidth,
  windowHeight,
  displayWidth,
}: {
  borderRadius: string | undefined;
  windowWidth: number;
  windowHeight: number;
  displayWidth: number;
}): MaskCorners {
  const tokens = (borderRadius ?? "0").trim().split(/\s+/);
  const expanded =
    tokens.length === 1
      ? [tokens[0], tokens[0], tokens[0], tokens[0]]
      : tokens.length === 2
        ? [tokens[0], tokens[1], tokens[0], tokens[1]]
        : tokens.length === 3
          ? [tokens[0], tokens[1], tokens[2], tokens[1]]
          : tokens.slice(0, 4);
  const radii = expanded.map((token) => {
    const percent = /^([\d.]+)%$/.exec(token ?? "");
    if (percent !== null) {
      const fraction = Number(percent[1]) / 100;
      return { rx: fraction * windowWidth, ry: fraction * windowHeight };
    }
    const px = pxOf(token) ?? 0;
    const radius = (px / displayWidth) * windowWidth;
    return { rx: radius, ry: radius };
  });
  const [topLeft, topRight, bottomRight, bottomLeft] = radii as [
    MaskCorners[number],
    MaskCorners[number],
    MaskCorners[number],
    MaskCorners[number],
  ];
  const factor = Math.min(
    1,
    windowWidth / Math.max(1e-9, topLeft.rx + topRight.rx),
    windowWidth / Math.max(1e-9, bottomLeft.rx + bottomRight.rx),
    windowHeight / Math.max(1e-9, topLeft.ry + bottomLeft.ry),
    windowHeight / Math.max(1e-9, topRight.ry + bottomRight.ry),
  );
  return radii.map((radius) => ({ rx: radius.rx * factor, ry: radius.ry * factor })) as unknown as MaskCorners;
}

function checkImage(element: El, safeZone: ImageSafeZone): KeepRegionKind | null | undefined {
  const style = parseStyle(element.attribs.style);
  const imageRatio = safeZone.width / safeZone.height;
  const isCovering = style["object-fit"] === "cover";
  const cropRatio = (isCovering ? parseAspectRatio(style["aspect-ratio"]) : null) ?? imageRatio;
  const borderRadius = style["border-radius"];
  if (cropRatio === imageRatio && (borderRadius === undefined || /^0(px)?$/.test(borderRadius.trim()))) {
    return undefined;
  }
  const [positionX, positionY] = (style["object-position"] ?? "50% 50%").trim().split(/\s+/);
  const windowFraction =
    imageRatio > cropRatio
      ? { width: cropRatio / imageRatio, height: 1 }
      : { width: 1, height: imageRatio / cropRatio };
  const window = {
    x: parsePercent(positionX, 0.5) * (1 - windowFraction.width),
    y: parsePercent(positionY, 0.5) * (1 - windowFraction.height),
    ...windowFraction,
  };
  const displayWidth = Number(element.attribs.width) > 0 ? Number(element.attribs.width) : DEFAULT_DISPLAY_WIDTH;
  const corners = parseCorners({
    borderRadius,
    windowWidth: window.width * imageRatio,
    windowHeight: window.height,
    displayWidth,
  });
  return findClippedRegion({ safeZone, window, corners });
}

export function countMaskClips({
  html,
  safeZones,
}: {
  html: string;
  safeZones: ReadonlyMap<string, ImageSafeZone>;
}): MaskClipReport {
  const report: MaskClipReport = { checkedCount: 0, clips: [] };
  if (safeZones.size === 0) return report;
  const parsed = parseHtml(html);
  for (const element of DomUtils.getElementsByTagName("img", parsed.root.children) as El[]) {
    const src = element.attribs.src ?? "";
    const safeZone = safeZones.get(src);
    if (safeZone === undefined) continue;
    const region = checkImage(element, safeZone);
    if (region === undefined) continue;
    report.checkedCount += 1;
    if (region !== null) report.clips.push({ src, region });
  }
  return report;
}

/*
  The batch line printed under the --dir table.
*/
export function formatMaskClipReport(reports: readonly { name: string; report: MaskClipReport }[]): string {
  const checked = reports.reduce((sum, entry) => sum + entry.report.checkedCount, 0);
  const clipped = reports.flatMap((entry) => entry.report.clips.map((clip) => ({ name: entry.name, ...clip })));
  if (checked === 0) return "Mask clips: no masked image had a safe zone sidecar.";
  const lines = [`Mask clips: ${clipped.length} of ${checked} masked or cropped images cut text, a face or a logo.`];
  for (const clip of clipped) lines.push(`- ${clip.name}: ${clip.region} cut in ${clip.src}`);
  return lines.join("\n");
}
