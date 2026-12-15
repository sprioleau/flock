import { formatImageFitHint } from "@flock/email-sdk";
import { toImageSafeZone, type StoredImageAnalysis } from "@/lib/image-regions/safe-zone-map";
import { api } from "@convex/_generated/api";
import { formatBrandNotesContextLine, sanitizeBrandNotes } from "@/lib/brand-notes";
import { formatBrandVoiceContextLine } from "@/lib/brand-voice";
import { formatBrandEmailDesignContextLine, sanitizeEmailDesignMarkdown } from "@/lib/brand-email-design";
import { formatBrandImageStyleContextLine, sanitizeImageStyleMarkdown } from "@/lib/brand-image-style";
import { MAX_IMAGE_STYLE_DOC_LENGTH } from "@/lib/brand-kit-extraction/assemble-image-style-doc";
import {
  getBrandAssetUrlForDocuments,
  getLiveThemeVariations,
  MAX_EMAIL_DESIGN_DOC_LENGTH,
  type BrandKit,
} from "@/lib/brand-kit";
import { fetchAuthQuery } from "@/lib/auth/auth-server";
import type {
  BrandGenerationAsset,
  BrandGenerationContext,
} from "@/lib/brand-generation-context";

/*
  Brand-kit context for the chat agent (item 26) — a compact, PER-REQUEST
  block describing the session's brand social links (so "update the footer
  links" turns into the brand's real profiles without the user pasting URLs)
  and its tone of voice (so generated copy sounds like the brand).

  Caching contract: the markup variant sends this block in the STABLE front
  of the request (appended to the system prompt after the static
  instructions, see assemble-prompt.ts), because it changes only when the
  user edits the kit, not turn to turn. It must never ride the volatile
  trailing document-context message, where it would be re-sent as fresh
  tokens on every request. The block is capped (see the budgets below) and
  the image-style document is a separate piece, included only for turns that
  use the images skill.

  Fails soft: any error (Convex down, no session, no kit) returns null and
  the turn proceeds without brand context.
*/

interface StoredSocialLink {
  platform: string;
  url: string;
}

export type { BrandGenerationContext } from "@/lib/brand-generation-context";

function safeContextText(text: string, maxLength: number): string {
  return text
    .replace(/[\u0000-\u001f]+/g, " ")
    .replace(/[<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

/*
  Prompt budgets for the brand block. The block rides the stable front of
  every request, so what it costs is paid on every turn. Colors, fonts, logo,
  voice notes, banned words (brand notes) and social links are never trimmed;
  only the long prose documents and the asset list are.
*/
export const BRAND_EMAIL_DESIGN_MAX_CHARS = 1800;
export const BRAND_IMAGE_STYLE_MAX_CHARS = 2400;
export const BRAND_CATALOG_MAX_SCRAPED_IMAGES = 2;

/*
  Headings in the order they are dropped when a saved markdown document is
  over budget: the lowest-value detail first. "level:3" drops every ###
  subsection, last first. The structured kit already carries colors and
  fonts, so the doc's color and type sections go before its voice and
  signature moves. Voice & Tone and any "Do Not" rules are never dropped.
*/
const EMAIL_DESIGN_DROP_ORDER = [
  "level:3",
  "components",
  "layout & structure",
  "color system",
  "typography",
  "signature moves",
];
const IMAGE_STYLE_DROP_ORDER = ["camera / rendering", "lighting & mood", "color", "signature elements"];

interface MarkdownSection {
  start: number;
  end: number;
  level: number;
  title: string;
}

function findMarkdownSections(lines: string[]): MarkdownSection[] {
  const headings = lines.flatMap((line, index) => {
    const match = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    return match === null ? [] : [{ index, level: match[1]!.length, title: match[2]!.toLowerCase() }];
  });
  return headings.map((heading, position) => {
    const next = headings.slice(position + 1).find((candidate) => candidate.level <= heading.level);
    return { start: heading.index, end: next?.index ?? lines.length, level: heading.level, title: heading.title };
  });
}

/*
  Fit a markdown document into maxChars. Whole sections are dropped in
  dropOrder until it fits; if it still does not, it is cut at the last blank
  line inside the budget. A document already within budget is returned as is.
*/
export function trimMarkdownToBudget({
  markdown,
  maxChars,
  dropOrder,
}: {
  markdown: string;
  maxChars: number;
  dropOrder: readonly string[];
}): string {
  if (markdown.length <= maxChars) {
    return markdown;
  }
  const lines = markdown.split("\n");
  const dropped = new Set<number>();
  const render = (): string => lines.filter((_, index) => !dropped.has(index)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const sections = findMarkdownSections(lines);
  for (const rule of dropOrder) {
    const matching =
      rule === "level:3"
        ? sections.filter((section) => section.level === 3).reverse()
        : sections.filter((section) => section.title === rule);
    for (const section of matching) {
      for (let index = section.start; index < section.end; index += 1) dropped.add(index);
      if (render().length <= maxChars) {
        return render();
      }
    }
  }
  const remaining = render();
  if (remaining.length <= maxChars) {
    return remaining;
  }
  const cut = remaining.slice(0, maxChars);
  const lastBreak = cut.lastIndexOf("\n\n");
  return (lastBreak > maxChars / 2 ? cut.slice(0, lastBreak) : cut).trim();
}

export interface BrandKitContextInput {
  name: string;
  sourceUrl?: string;
  fonts: { heading: string; body: string };
  colors?: BrandGenerationContext["colors"];
  imageStyleDoc?: BrandGenerationContext["imageStyleDoc"];
  notes?: string;
  sourceImages?: (StoredImageAnalysis & { alt?: string })[];
  logoUrl?: string;
  logoConfirmedAtMs?: number;
  socialImageUrl?: string;
  socialImageConfirmedAtMs?: number;
}

export function toBrandGenerationContext(brandKit: BrandKitContextInput): BrandGenerationContext {
  const assets: BrandGenerationAsset[] = (brandKit.sourceImages ?? [])
    .filter((image) => image.url.startsWith("https://"))
    .slice(0, 5)
    .map((image, index) => {
      const safeZone = toImageSafeZone(image);
      const fitHint = safeZone === undefined ? "" : formatImageFitHint(safeZone);
      return {
        name: safeContextText(image.alt ?? `Brand image ${index + 1}`, 80),
        kind: "scraped",
        url: image.url,
        ...(image.width === undefined ? {} : { width: image.width }),
        ...(image.height === undefined ? {} : { height: image.height }),
        ...(fitHint === "" ? {} : { fitHint }),
      };
    });
  /*
    The logo and social card are in use as soon as the scan saved them — no
    confirm step (see getBrandAssetUrlForDocuments for what stays out).
  */
  const logoUrl = getBrandAssetUrlForDocuments({ brandKit, kind: "logo" });
  if (logoUrl !== null) {
    assets.unshift({ name: "Brand logo", kind: "logo", url: logoUrl });
  }
  const socialImageUrl = getBrandAssetUrlForDocuments({ brandKit, kind: "socialCard" });
  if (socialImageUrl !== null) {
    assets.push({ name: "Social card", kind: "social-card", url: socialImageUrl });
  }
  const notes = sanitizeBrandNotes(brandKit.notes ?? "");
  return {
    brandName: safeContextText(brandKit.name, 80),
    ...(brandKit.sourceUrl === undefined ? {} : { sourceUrl: safeContextText(brandKit.sourceUrl, 300) }),
    fonts: {
      heading: safeContextText(brandKit.fonts.heading, 160),
      body: safeContextText(brandKit.fonts.body, 160),
    },
    colors: (brandKit.colors ?? []).slice(0, 8),
    ...(brandKit.imageStyleDoc === undefined ? {} : { imageStyleDoc: brandKit.imageStyleDoc }),
    ...(notes.length === 0 ? {} : { notes }),
    assets: assets.slice(0, 8),
  };
}

function formatBrandIdentityContextLine({ context }: { context: BrandGenerationContext }): string {
  const identity = [
    `Brand identity for "${context.brandName}" (fresh data from the saved kit):`,
    context.sourceUrl === undefined ? "" : `Source: ${context.sourceUrl}`,
    `Fonts: heading=${context.fonts.heading}; body=${context.fonts.body}`,
    context.colors.length === 0
      ? ""
      : `Palette roles: ${context.colors.map((color) => `${safeContextText(color.name, 40)}=${color.hex} (${color.category})`).join(", ")}`,
  ].filter((line) => line.length > 0);
  return identity.join("\n");
}

/*
  Keep the logo and the social card (named, verified brand assets) and only a
  few scraped images: the scraped list is the long tail and the model can ask
  for a library or generated image instead. The generation context keeps the
  full list for the image routes.
*/
function capCatalogAssets(assets: BrandGenerationAsset[]): BrandGenerationAsset[] {
  let scrapedKept = 0;
  return assets.filter((asset) => {
    if (asset.kind !== "scraped") {
      return true;
    }
    scrapedKept += 1;
    return scrapedKept <= BRAND_CATALOG_MAX_SCRAPED_IMAGES;
  });
}

function formatBrandAssetCatalogContextLine({
  assets,
}: {
  assets: BrandGenerationAsset[];
}): string | null {
  if (assets.length === 0) {
    return null;
  }
  return [
    "Compact durable brand-asset catalog (use exact URLs when selecting a named asset; do not invent or fetch alternatives):",
    ...assets.map((asset) => {
      const dimensions =
        asset.width !== undefined && asset.height !== undefined
          ? `${Math.round(asset.width)}x${Math.round(asset.height)}`
          : "unknown dimensions";
      /*
        The fit hint is a handful of tokens ("ok circle/16:9; arch cuts
        face; has text") so the model can pick masks and keep captions off
        pictures that already carry words.
      */
      const fit = asset.fitHint === undefined ? "" : ` | ${asset.fitHint}`;
      return `- ${safeContextText(asset.name, 80)} | ${safeContextText(asset.kind, 40)} | ${dimensions} | ${asset.url}${fit}`;
    }),
  ].join("\n");
}

/*
  Format the one-line fresh-context entry, or null when there is nothing.
*/
export function formatBrandSocialContextLine({
  brandName,
  socialLinks,
}: {
  brandName: string;
  socialLinks: StoredSocialLink[];
}): string | null {
  if (socialLinks.length === 0) {
    return null;
  }
  const pairs = socialLinks.map(({ platform, url }) => `${platform}=${url}`).join(", ");
  return `Brand social links (from the user's saved brand kit "${brandName}" — use these exact URLs when adding or updating social/footer links): ${pairs}`;
}

/*
  Tell the agent whether a saved kit exists before it chooses a source-page
  style. Names are enough to identify saved themes; the actual globals remain
  browser-owned and are never copied into prompt text.
*/
export function formatBrandThemeContextLine({
  brandName,
  variations,
}: {
  brandName: string;
  variations: { name: string; deletedAtMs?: number }[];
}): string {
  const liveThemeNames = getLiveThemeVariations(variations).map((variation) => variation.name);
  const savedThemes =
    liveThemeNames.length === 0 ? "none" : liveThemeNames.join(", ");
  return `An active saved brand kit is bound to this canvas: "${brandName}". Its live saved email themes are: ${savedThemes}. For an ordinary new branded email, use the kit's selected/current variation by default. An explicit clean, unstyled, or "without the brand" request opts out. If a page read this turn also has a usable native theme, explicit source choices such as "use the blog post's style or design", "use the source page's style or design", "use the website's style or design", or "match the linked page" mean use the page style; explicit current-brand choices such as "use the current brand kit", "use the active brand style or design", "use our brand style/design", or "keep the current brand style" mean use this kit. A URL or "based on" alone is not a style choice.`;
}

export interface ResolvedBrandContext {
  /*
    The stable, capped brand block (theme, identity, social, voice, notes,
    email-design guidance, asset catalog). No image-style document.
  */
  block: string;
  /*
    The saved image-style guidance, or null. Sent only on turns that use the
    images skill; it is the largest optional piece and most turns never read it.
  */
  imageStyleBlock: string | null;
  generation: BrandGenerationContext;
}

/*
  The kit fields the context block reads. Structural, so both the Convex
  document and the demo kits (lib/demo-brands) fit it.
*/
export type BrandContextKit = BrandKitContextInput & {
  variations: { name: string; deletedAtMs?: number }[];
  socialLinks?: StoredSocialLink[];
  toneOfVoice?: BrandKit["toneOfVoice"];
  emailDesignDoc?: BrandKit["emailDesignDoc"];
};

/*
  The PURE half of resolveBrandContext: a kit in, the fresh-layer block and
  the generation context out. No Convex, so the token scoreboard (lib/bench)
  formats a kit exactly the way a real request does.
*/
export function buildBrandContextFromKit(brandKit: BrandContextKit): ResolvedBrandContext {
  const generation = toBrandGenerationContext(brandKit);
  const emailDesignDoc =
    brandKit.emailDesignDoc === undefined
      ? undefined
      : {
          ...brandKit.emailDesignDoc,
          markdown: trimMarkdownToBudget({
            markdown: sanitizeEmailDesignMarkdown({
              markdown: brandKit.emailDesignDoc.markdown,
              maxLength: MAX_EMAIL_DESIGN_DOC_LENGTH,
            }),
            maxChars: BRAND_EMAIL_DESIGN_MAX_CHARS,
            dropOrder: EMAIL_DESIGN_DROP_ORDER,
          }),
        };
  const imageStyleDoc =
    generation.imageStyleDoc === undefined
      ? undefined
      : {
          ...generation.imageStyleDoc,
          markdown: trimMarkdownToBudget({
            markdown: sanitizeImageStyleMarkdown({
              markdown: generation.imageStyleDoc.markdown,
              maxLength: MAX_IMAGE_STYLE_DOC_LENGTH,
            }),
            maxChars: BRAND_IMAGE_STYLE_MAX_CHARS,
            dropOrder: IMAGE_STYLE_DROP_ORDER,
          }),
        };
  const lines = [
    formatBrandThemeContextLine({ brandName: generation.brandName, variations: brandKit.variations }),
    formatBrandIdentityContextLine({ context: generation }),
    formatBrandSocialContextLine({
      brandName: generation.brandName,
      socialLinks: brandKit.socialLinks ?? [],
    }),
    formatBrandVoiceContextLine({
      brandName: generation.brandName,
      toneOfVoice: brandKit.toneOfVoice,
    }),
    formatBrandNotesContextLine({ brandName: generation.brandName, notes: generation.notes }),
    formatBrandEmailDesignContextLine({
      brandName: generation.brandName,
      emailDesignDoc,
    }),
    formatBrandAssetCatalogContextLine({ assets: capCatalogAssets(generation.assets) }),
  ].filter((line): line is string => line !== null);
  return {
    block: lines.join("\n\n"),
    imageStyleBlock: formatBrandImageStyleContextLine({ brandName: generation.brandName, imageStyleDoc }),
    generation,
  };
}

/*
  Resolve the current canvas's kit first, then fall back to the caller's
  session kit only when no document identity is available.
*/
type StoredDocumentRow = NonNullable<
  Awaited<ReturnType<typeof fetchAuthQuery<typeof api.documents.getDocumentByKey>>>
>;

export async function resolveBrandContext({
  sessionId,
  documentId,
  readDocument,
}: {
  sessionId: string | null;
  documentId?: string | null;
  /*
    The turn's shared, already-in-flight read of the document row, so the
    chat POST fetches it once. Falls back to its own read when absent.
  */
  readDocument?: () => Promise<{ canvasId: StoredDocumentRow["canvasId"] } | null>;
}): Promise<ResolvedBrandContext | null> {
  if (sessionId === null && (documentId === undefined || documentId === null)) {
    return null;
  }
  try {
    const document =
      documentId === undefined || documentId === null
        ? null
        : await (readDocument ?? (() => fetchAuthQuery(api.documents.getDocumentByKey, { documentKey: documentId })))();
    const resolved =
      document !== null
        ? await fetchAuthQuery(api.brandKits.getBrandKitForCanvas, { canvasId: document.canvasId })
        : sessionId === null
          ? null
          : await fetchAuthQuery(api.brandKits.getActiveBrandKit, { sessionId });
    const brandKit = resolved === null ? null : "kit" in resolved ? resolved.kit : resolved;
    if (brandKit === null) {
      return null;
    }
    return buildBrandContextFromKit(brandKit);
  } catch (error) {
    console.error(
      JSON.stringify({
        tag: "flock.chat.brandContextFailed",
        message: error instanceof Error ? error.message.slice(0, 300) : String(error),
      }),
    );
    return null;
  }
}

/*
  Compatibility wrapper for callers that only need the fresh prompt block.
*/
export async function buildBrandContextBlock({
  sessionId,
  documentId = null,
}: {
  sessionId: string | null;
  documentId?: string | null;
}): Promise<string | null> {
  return (await resolveBrandContext({ sessionId, documentId }))?.block ?? null;
}
