import { listBrandLogoCandidatesForDocuments, type BrandKit, type BrandLogoVariant } from "@/lib/brand-kit";
import { isLogoFileUsable } from "@/lib/brand-logo-selection";
import { probeAssetUrl, type AssetProbeResult } from "@/lib/brand-kit-extraction/fetch-page";
import { addLogoVariantTones, type FetchSvgText } from "@/lib/brand-kit-extraction/logo-variant-tone";

/*
  Use-time check of the kit's logo files, for kits scanned before the scan
  learned to reject empty and non-image logos (a 0-byte favicon saved as a
  brand's logo showed its alt text in every email).

  Cheap by design. The kit's stored metadata decides first (a rehosted logo
  is already a verified copy in storage and is never probed; favicon-class
  files are dropped by `listBrandLogoCandidatesForDocuments`). Only a
  remaining site-hosted candidate is probed, with one HEAD request whose
  verdict is cached for a while per address, so repeated drafts for one brand
  cost nothing. A probe that fails to answer is not evidence against the file
  and keeps it.

  The same cached pass reads an SVG candidate's fills when the kit does not
  say which background it was drawn for, so the contrast pick in brand-logo.ts
  has something to go on.
*/

const PROBE_TIMEOUT_MS = 2_500;
const VERDICT_TTL_MS = 15 * 60 * 1000;
const MAX_PROBED_CANDIDATES = 4;

export type LogoProbe = (url: string) => Promise<AssetProbeResult>;

interface CachedVerdict {
  isUsable: boolean;
  expiresAtMs: number;
}

const verdictCache = new Map<string, CachedVerdict>();
const toneCache = new Map<string, { background: "light" | "dark" | null; expiresAtMs: number }>();

export function clearBrandLogoCheckCache(): void {
  verdictCache.clear();
  toneCache.clear();
}

function defaultProbe(url: string): Promise<AssetProbeResult> {
  return probeAssetUrl({ url, method: "HEAD", timeoutMs: PROBE_TIMEOUT_MS });
}

async function isCandidateUsable({
  url,
  probe,
  nowMs,
}: {
  url: string;
  probe: LogoProbe;
  nowMs: number;
}): Promise<boolean> {
  const cached = verdictCache.get(url);
  if (cached !== undefined && cached.expiresAtMs > nowMs) {
    return cached.isUsable;
  }
  let isUsable = true;
  try {
    const result = await probe(url);
    if (result.isOk) {
      isUsable =
        result.status >= 200 &&
        result.status < 300 &&
        isLogoFileUsable({ contentType: result.contentType, byteLength: result.contentLength });
      /*
        HEAD that answers 405 or omits a type is ambiguous, not a defect.
      */
      if (result.status === 405 || result.status === 501 || result.contentType === "") {
        isUsable = true;
      }
    }
  } catch {
    isUsable = true;
  }
  verdictCache.set(url, { isUsable, expiresAtMs: nowMs + VERDICT_TTL_MS });
  return isUsable;
}

/*
  The kit with its logo settled for documents: unusable site-hosted logos
  removed (the next candidate leads) and each SVG candidate's tone filled in.
  The kit is returned unchanged when there is nothing to fix.
*/
export async function prepareBrandKitLogo({
  brandKit,
  probe = defaultProbe,
  fetchSvgText,
  nowMs = Date.now(),
}: {
  brandKit: BrandKit;
  probe?: LogoProbe;
  fetchSvgText?: FetchSvgText;
  nowMs?: number;
}): Promise<BrandKit> {
  const candidates = listBrandLogoCandidatesForDocuments({ brandKit });
  if (candidates.length === 0) {
    return brandKit.logoUrl === undefined ? brandKit : withoutLogo(brandKit);
  }
  const isPrimarySaved = brandKit.logoConfirmedAtMs !== undefined && candidates[0]?.url === brandKit.logoUrl;
  const checked = await Promise.all(
    candidates.slice(0, MAX_PROBED_CANDIDATES).map(async (candidate, index) => ({
      candidate,
      isUsable: index === 0 && isPrimarySaved ? true : await isCandidateUsable({ url: candidate.url, probe, nowMs }),
    })),
  );
  const usable = [
    ...checked.filter((entry) => entry.isUsable).map((entry) => entry.candidate),
    ...candidates.slice(MAX_PROBED_CANDIDATES),
  ];
  const toned = await addCachedTones({
    variants: usable.map((candidate, index): BrandLogoVariant => ({
      url: candidate.url,
      kind: index === 0 ? "primary" : candidate.isMark === true ? "mark" : "wordmark",
      ...(candidate.background === undefined ? {} : { background: candidate.background }),
    })),
    fetchSvgText,
    nowMs,
  });
  const [head] = toned;
  if (head === undefined) {
    return withoutLogo(brandKit);
  }
  const isHeadUnchanged = head.url === brandKit.logoUrl;
  const { logoConfirmedAtMs, ...rest } = brandKit;
  return {
    ...rest,
    logoUrl: head.url,
    ...(isHeadUnchanged && logoConfirmedAtMs !== undefined ? { logoConfirmedAtMs } : {}),
    logoVariants: toned,
  };
}

function withoutLogo(brandKit: BrandKit): BrandKit {
  const rest: BrandKit = { ...brandKit };
  delete rest.logoUrl;
  delete rest.logoConfirmedAtMs;
  delete rest.logoVariants;
  return rest;
}

async function addCachedTones({
  variants,
  fetchSvgText,
  nowMs,
}: {
  variants: BrandLogoVariant[];
  fetchSvgText: FetchSvgText | undefined;
  nowMs: number;
}): Promise<BrandLogoVariant[]> {
  const unknown = variants.filter(
    (variant) => variant.background === undefined && (toneCache.get(variant.url)?.expiresAtMs ?? 0) <= nowMs,
  );
  const resolved = await addLogoVariantTones({
    variants: unknown,
    ...(fetchSvgText === undefined ? {} : { fetchSvgText }),
  });
  for (const variant of resolved) {
    toneCache.set(variant.url, { background: variant.background ?? null, expiresAtMs: nowMs + VERDICT_TTL_MS });
  }
  return variants.map((variant) => {
    if (variant.background !== undefined) {
      return variant;
    }
    const background = toneCache.get(variant.url)?.background;
    return background === null || background === undefined ? variant : { ...variant, background };
  });
}
