import { DEFAULT_GLOBAL_STYLES, type GlobalStyles, type ImageFocalPoint, type ImageRegions } from "@flock/email-sdk";
import { MAX_IMAGE_STYLE_DOC_LENGTH } from "./brand-kit-extraction/assemble-image-style-doc";
import { getWcagContrastRatio, parseHexColor } from "./brand-kit-extraction/color-utils";
import { validateBrandAssetUrl } from "./brand-asset-url";
import { getBrandWebFontsValidationErrors, type BrandWebFont } from "./brand-kit-web-fonts";
import { getLogoFormatRank, isFaviconClassUrl, type LogoCandidate } from "./brand-logo-selection";
import type { BrandSocialLink } from "./social-links";

/**
 * Brand kit — the data contract behind the studio's theme selector.
 *
 * CONTRACT FOR THE FUTURE PIPELINE (Phase 7.4 / backlog §10.9): a scrape step
 * will fetch a user-provided website URL, extract palette / logo / fonts, and
 * an agent will generate a {@link BrandKit} — including 3–4 color
 * {@link ThemeVariation}s with adequately contrasting foreground/background
 * combinations. That pipeline must emit EXACTLY this shape; the theme
 * selector UI (components/studio/theme/) codes against it and nothing else.
 *
 * Until then, {@link MOCK_BRAND_KIT} below stands in with hand-tuned
 * variations. Swap the mock for pipeline output and the UI keeps working.
 *
 * Invariants the pipeline must honor (enforced for the mock by a dev-time
 * check at the bottom of this file):
 * - Every variation's `globals` is a COMPLETE payload (`Required<GlobalStyles>`).
 *   `applyTheme` replaces `root.properties.globals` wholesale, so omitted keys
 *   would silently revert to renderer defaults; complete payloads keep each
 *   theme self-contained and make current-theme detection exact.
 * - Body-text legibility: paragraph and heading text colors, the link color,
 *   and the button label color must each hit WCAG-AA contrast (≥ 4.5:1)
 *   against the background they sit on (content background / button fill).
 *   Use {@link getContrastRatio} — compute it, don't eyeball it.
 * - Layout keys (`contentWidth`, `baseSpacing`, paddings) stay at renderer
 *   defaults unless the brand explicitly demands otherwise: a theme switch
 *   should restyle the email, not reflow it.
 */

/*
  Font stacks the brand kit was built around (email-safe CSS stacks).
*/
export interface BrandKitFonts {
  /*
    Stack used for headings (and any display text).
  */
  heading: string;
  /*
    Stack used for paragraphs, buttons, and other body text.
  */
  body: string;
}

/*
  One selectable theme: a named, complete `root.properties.globals` payload.
  Applying it is exactly one `applyTheme` operation. Everything the swatch UI
  renders (Aa glyph colors, background circles) is read straight from
  `globals` — no separate display fields to drift out of sync.
*/
export interface ThemeVariation {
  /*
    Stable id, unique within the kit (e.g. "warm-sand").
  */
  id: string;
  /*
    Short human-readable name shown in the dropdown (e.g. "Warm Sand").
  */
  name: string;
  /*
    The complete globals payload — the exact `applyTheme` argument.
  */
  globals: Required<GlobalStyles>;
  /*
    SOFT DELETION (brand-kit-user-control §14.5b). Set when the user deleted
    this theme; the row survives so the id — which is what every draft pointer
    names — survives with it. Restoring clears the field and every draft that
    pointed here is linked again, overrides intact, without a single document
    write. A hard delete could not offer that: a re-created theme slugs to a
    NEW id, so the link would be gone forever.

    Absent means live. Every read that answers "what themes does this kit
    have" filters through {@link getLiveThemeVariations} — the dropdown, the
    8-theme cap, propagation targets and {@link findMatchingVariation} — so a
    deleted theme cannot be picked, matched, targeted, or counted.
  */
  deletedAtMs?: number;
}

/**
 * The soft-deletion flag on its own — the minimum a caller has to carry to be
 * filtered. Declared separately because a Convex ROW's variation is typed
 * `globals: Record<string, any>` (the table validator's deliberate `v.any()`),
 * not `Required<GlobalStyles>`, so a filter constrained to the full
 * {@link ThemeVariation} would force a cast at every server call site. This is
 * the honest constraint: filtering reads one optional number and nothing else.
 */
export interface SoftDeletableVariation {
  deletedAtMs?: number;
}

/*
  True while a variation has not been soft-deleted.
*/
export function isThemeVariationLive(variation: SoftDeletableVariation): boolean {
  return variation.deletedAtMs === undefined;
}

/*
  The themes a kit actually HAS, as against the rows it still stores. THE
  filter for soft deletion: every surface that offers, matches, targets or
  counts a theme goes through here, so "a deleted theme is invisible" is one
  function rather than a rule each call site has to remember. Generic in the
  element type, so it hands back exactly what it was given.
*/
export function getLiveThemeVariations<Variation extends SoftDeletableVariation>(
  variations: Variation[],
): Variation[] {
  return variations.filter((variation) => isThemeVariationLive(variation));
}

/*
  Where a piece of kit data came from — the re-scrape reconciliation key
  (brand-kit-user-control §8.2). "scraped" = deterministic extraction,
  "agent" = the model proposed it, "user" = a human authored or overrode it.
  Anything marked "user" (or carrying `userEditedAtMs`) SURVIVES a re-scrape.
*/
export type BrandDataOrigin = "scraped" | "agent" | "user";

/*
  Brand role a color plays. Fixed enum on purpose — see the note below.
*/
export type BrandColorCategory = "primary" | "secondary" | "accent";

/*
  One AUTHORED brand color (brand-kit-user-control §3.2).

  This is a curated PALETTE — a named source for the color picker and for the
  agent — NOT a token layer. Documents store literal hex values, so editing a
  hex here never repaints an existing draft; the panel says so in words.
  Renaming and deleting are always safe for the same reason.
*/
export interface BrandColor {
  /*
    Stable id; survives renames and recolors.
  */
  id: string;
  /*
    Normalized #rrggbb — the only value that ever renders.
  */
  hex: string;
  /*
    Human-meaningful name ("Banana"). Agent-proposed, human-overridable.
  */
  name: string;
  /*
    Brand role (fixed enum: the agent needs a reliable "the primary color").
  */
  category: BrandColorCategory;
  /*
    Ordering within a category.
  */
  orderIndex: number;
  origin: BrandDataOrigin;
  /*
    The CSS custom property the scrape saw this color declared as ("--banana").
  */
  sourceVariableName?: string;
  /*
    Harvested usage count (RankedColor.count) — provenance for "why this color?".
  */
  sourceUsageCount?: number;
  /*
    Set when a human touched this entry — the re-scrape lock (§8.2).
  */
  userEditedAtMs?: number;
}

/*
  How formal the brand's copy reads.
*/
export type BrandVoiceFormality = "casual" | "neutral" | "formal";
/*
  Whether the brand speaks as "we" or refers to itself in the third person.
*/
export type BrandVoicePerson = "first-person-plural" | "third-person";

/*
  The vocabulary the "Sounds like" field offers (brand-kit-v2 §4). Picking
  from a set beats a free-text box here: a person asked to describe a voice
  in their own words either freezes or writes a sentence, and the model reads
  these words better when they are drawn from a small, consistent list — the
  scrape proposes from the SAME list (generate-brand-kit.ts).

  `descriptors` stays `string[]` on the row on purpose: kits saved before
  this list existed (and any future addition to it) keep their words instead
  of being silently dropped. The editor shows an off-vocabulary word as a
  selected chip the user can turn off.
*/
export const BRAND_VOICE_DESCRIPTOR_OPTIONS = [
  "serious",
  "playful",
  "energetic",
  "warm",
  "authoritative",
  "irreverent",
  "plainspoken",
  "optimistic",
  "technical",
] as const;

export type BrandVoiceDescriptor = (typeof BRAND_VOICE_DESCRIPTOR_OPTIONS)[number];

/*
  A descriptor as it reads in the UI ("plainspoken" → "Plainspoken").
*/
export function getBrandVoiceDescriptorLabel(descriptor: string): string {
  return descriptor.charAt(0).toUpperCase() + descriptor.slice(1);
}

/*
  The words the editor offers: the vocabulary, plus anything already stored
  that is not in it (an older kit, or a scrape from before the vocabulary
  existed). An unknown stored word stays visible and removable instead of
  disappearing the first time the panel is opened.
*/
export function getBrandVoiceDescriptorChoices(selected: string[]): string[] {
  const vocabulary: string[] = [...BRAND_VOICE_DESCRIPTOR_OPTIONS];
  return [...vocabulary, ...selected.filter((descriptor) => !vocabulary.includes(descriptor))];
}

/**
 * Turn one word on or off. Selecting past {@link MAX_VOICE_DESCRIPTORS} is a
 * no-op (the chip is disabled too — the cap is shown, never enforced by
 * silently dropping the user's earlier picks). Deselecting always works, so a
 * kit that arrived over the cap can be edited back down.
 */
export function toggleBrandVoiceDescriptor({
  selected,
  descriptor,
}: {
  selected: string[];
  descriptor: string;
}): string[] {
  if (selected.includes(descriptor)) {
    return selected.filter((entry) => entry !== descriptor);
  }
  if (selected.length >= MAX_VOICE_DESCRIPTORS) {
    return selected;
  }
  return [...selected, descriptor];
}

/*
  The brand's tone of voice (brand-kit-user-control §5.2): coarse axes with
  enough structure to be usable deterministically, plus the freeform space
  that actually carries nuance.

  SECURITY NOTE: `guidance` and `avoid` are the first kit fields whose content
  is PROSE the model reads. When scraped they are untrusted page-derived
  content — format them as a delimited data block, never as imperative system
  instructions (see lib/brand-voice.ts, which is the only sanctioned way to
  put this in front of a model).
*/
export interface BrandToneOfVoice {
  /*
    1–3 short adjectives ("warm", "irreverent", "precise").
  */
  descriptors: string[];
  formality?: BrandVoiceFormality;
  person?: BrandVoicePerson;
  /*
    Freeform direction, shown to the model verbatim inside a data block.
  */
  guidance?: string;
  /*
    Words/phrases the brand does not use — the highest-signal field in practice.
  */
  avoid?: string[];
  origin: BrandDataOrigin;
  userEditedAtMs?: number;
}

/*
  email-design.md — standing brand guidance the agent reads (the CEILING over
  the structured kit's FLOOR). Prose only; the model reads `markdown` verbatim
  from a sanitized data block. `origin` is the re-scrape lock: "user" survives
  a later scrape. See apps/web/src/lib/brand-email-design.ts for the injection.
*/
export interface BrandEmailDesignDoc {
  markdown: string;
  origin: BrandDataOrigin;
  userEditedAtMs?: number;
}

/*
  The only document shape accepted by a wholesale scrape save. User
  provenance and its timestamp are intentionally absent from this type.
*/
export type BrandMachineEmailDesignDoc = {
  markdown: string;
  origin: Exclude<BrandDataOrigin, "user">;
};

/*
  image-style.md — standing visual direction for image selection and
  generation. It follows the same scrape/user ownership lifecycle as the
  email design document.
*/
export interface BrandImageStyleDoc {
  markdown: string;
  origin: BrandDataOrigin;
  userEditedAtMs?: number;
}

/*
  The only document shape accepted by a wholesale scrape save.
*/
export type BrandMachineImageStyleDoc = {
  markdown: string;
  origin: Exclude<BrandDataOrigin, "user">;
};

/*
  One representative image harvested from the source page. The URL begins as
  bounded scrape evidence and becomes a durable Asset Library URL before the
  kit is saved; intrinsic metadata supports useful previews and selection.
*/
export interface BrandSourceImage {
  url: string;
  alt?: string;
  width?: number;
  height?: number;
  /*
    The image's safe zone, once analysed (lib/image-regions). Written only
    by imageRegions.saveImageAnalysis; a kit read with it saves it back.
  */
  regions?: ImageRegions;
  focalPoint?: ImageFocalPoint;
  isPhoto?: boolean;
  analysisVersion?: number;
}

/*
  One logo variant the brand scan found on the site (header wordmark, white
  footer version, square mark, site icon…). Kit METADATA, never a document
  asset: the kit's one logo is `logoUrl` (the primary), so nothing that
  writes a document reads a variant.

  - `kind`: "primary" is the kit's `logoUrl` as scraped; "inverse" is meant
    for the opposite background to the primary; "mark" is a square symbol or
    site icon; "footer" is a footer logo that is not inverse; "wordmark" is
    any other full logo.
  - `background`: the background the variant is meant to sit on, when the
    page says so (fill colors, a dark band, "white" in the file name). Absent
    when unknown.
  - `source`: where on the page it was found.
*/
export const BRAND_LOGO_VARIANT_KINDS = ["primary", "inverse", "mark", "wordmark", "footer"] as const;
export type BrandLogoVariantKind = (typeof BRAND_LOGO_VARIANT_KINDS)[number];
export const BRAND_LOGO_VARIANT_SOURCES = ["og-logo", "json-ld", "header", "footer", "icon"] as const;
export type BrandLogoVariantSource = (typeof BRAND_LOGO_VARIANT_SOURCES)[number];

export interface BrandLogoVariant {
  url: string;
  kind: BrandLogoVariantKind;
  background?: "light" | "dark";
  source?: BrandLogoVariantSource;
}

const BRAND_LOGO_VARIANT_LABELS: Record<BrandLogoVariantKind, string> = {
  primary: "Logo",
  inverse: "Inverse logo",
  mark: "Mark",
  wordmark: "Wordmark",
  footer: "Footer logo",
};

/*
  A short human label for a logo variant ("Inverse logo", "Mark", …).
*/
export function getBrandLogoVariantLabel(variant: BrandLogoVariant): string {
  return BRAND_LOGO_VARIANT_LABELS[variant.kind];
}

/*
  The variants worth showing NEXT TO the kit's Logo card: everything but the
  primary, which the Logo card already shows (and which, once rehosted, has
  a different, durable URL).
*/
export function listExtraBrandLogoVariants(
  kit: Pick<BrandKit, "logoUrl" | "logoVariants">,
): BrandLogoVariant[] {
  return (kit.logoVariants ?? []).filter(
    (variant) => variant.kind !== "primary" && variant.url !== kit.logoUrl,
  );
}

/*
  The browser-rendered source preview returned by generation. This is
  TRANSIENT by design: buildSaveBrandKitPayload deliberately excludes it, so
  a bounded screenshot can render immediately without putting a multi-megabyte
  base64 value in Convex. The durable provenance is sourceUrl + sourceImages;
  a later visit can render the source again when a fresh screenshot is needed.
*/
export interface BrandSourceScreenshot {
  dataUrl: string;
  mediaType: "image/jpeg";
  width: number;
  height: number;
  byteLength: number;
}

export const MAX_BRAND_SOURCE_IMAGES = 5;
export const MAX_BRAND_SOURCE_SCREENSHOT_BYTES = 3 * 1024 * 1024;

/*
  A brand kit: source provenance, brand basics, and its theme variations.
*/
export interface BrandKit {
  /*
    The scraped site, once the pipeline exists. Absent for mock/manual kits.
  */
  sourceUrl?: string;
  /*
    Generation-only rendered preview; intentionally not persisted.
  */
  sourceScreenshot?: BrandSourceScreenshot;
  /*
    Up to five verified representative source-page images. Generated previews
    initially carry guarded external URLs; the background save rehosts each
    successful image and persists only its durable Asset Library URL here.
  */
  sourceImages?: BrandSourceImage[];
  /*
    Brand name (scraped or user-provided).
  */
  name: string;
  /*
    Font stacks extracted for the brand: always email-safe. With webFonts
    they are the backup every client without web fonts shows.
  */
  fonts: BrandKitFonts;
  /*
    The brand's own web fonts (Inter, Poppins), at most MAX_BRAND_WEB_FONTS,
    each loaded from an https stylesheet or font file and setting the
    heading or body role. Drafts put them first in the role's stack, ahead
    of the email-safe `fonts` (lib/brand-kit-web-fonts.ts). Absent on every
    kit that has none, which behaves exactly as kits always did.
  */
  webFonts?: BrandWebFont[];
  /*
    Brand logo. As scanned: the site's address for it (absolute URL from the
    head metadata / masthead, or a `data:image/svg+xml` URI). Once rehosted
    (automatically, right after the scan saves): the durable Convex storage
    serving URL. Document-writing code reads it through
    getBrandAssetUrlForDocuments, never directly.
  */
  logoUrl?: string;
  /*
    Every distinct logo variant the scan found, primary first (at most
    MAX_LOGO_VARIANTS). Suggestions only — see BrandLogoVariant.
  */
  logoVariants?: BrandLogoVariant[];
  /*
    The site's explicit favicon, shown as identity evidence in the chat card.
  */
  faviconUrl?: string;
  /*
    Set (server-side) when the logo was rehosted into Convex storage. The
    field keeps its historical name; no person has to confirm anything.
  */
  logoConfirmedAtMs?: number;
  /*
    The site's og:image social-card URL — same scanned→rehosted lifecycle.
  */
  socialImageUrl?: string;
  /*
    Set (server-side) when the social card was rehosted into Convex storage.
  */
  socialImageConfirmedAtMs?: number;
  /*
    Monotonic save counter (server-managed; absent on unsaved/mock kits).
  */
  revision?: number;
  /*
    True while this row is the untouched Flock STARTER kit (§14.5c) — the kit
    seeded so a user whose site cannot be scraped still has something to edit.

    Drives exactly one thing: the panel's "Starter" badge and the copy beside
    it. Server-managed, and cleared by the two gestures that make the kit the
    user's own — renaming it, or replacing it with a scrape.
  */
  isStarterKit?: boolean;
  /*
    The brand's social profile links (item 26), one per platform, extracted
    deterministically (JSON-LD sameAs → footer/nav scan). Used by the footer
    fill affordance and exposed to the chat agent's per-request context.
  */
  socialLinks?: BrandSocialLink[];
  /**
   * The AUTHORED palette (§3). When present and non-empty it REPLACES the
   * derived palette in {@link getBrandKitPalette}; absent means legacy/mock
   * kits keep today's derivation, so nothing needs migrating.
   */
  colors?: BrandColor[];
  /*
    The brand's tone of voice (§5) — kit metadata; nothing renders from it.
  */
  toneOfVoice?: BrandToneOfVoice;
  /*
    Free-text brand notes (voice rules, banned words, offer rules), at most
    MAX_BRAND_NOTES_LENGTH characters. Server-managed through
    updateBrandKitNotes; a save never carries it.
  */
  notes?: string;
  /*
    email-design.md standing guidance (§3) — the CEILING. Kit metadata read by
    the agent; nothing renders it into a document, so it never bumps revision.
  */
  emailDesignDoc?: BrandEmailDesignDoc;
  /*
    image-style.md standing visual direction for later email imagery.
  */
  imageStyleDoc?: BrandImageStyleDoc;
  /*
    3–4 agent-generated color variations; the theme dropdown's content.
  */
  variations: ThemeVariation[];
  /**
   * The themes the user SOFT-DELETED (§14.5b), newest deletion last. Present
   * only on kits read from a stored row, and never on a scrape's output.
   *
   * KIT METADATA, NOT CONTENT. Nothing renders it, nothing applies it, and it
   * is deliberately kept OUT of {@link variations} so every existing consumer
   * — the dropdown, the palette derivation, contrast validation, propagation
   * — keeps meaning "the themes this kit has" without knowing deletion exists.
   * Two surfaces need it: the panel's Restore affordance (the payoff of soft
   * deletion, and the reason an undo outlives the click that caused it), and
   * id uniqueness — a deleted row still occupies its id, so the add form has
   * to count it as taken or the server would refuse the collision.
   */
  deletedVariations?: ThemeVariation[];
}

/*
  The `saveBrandKit` mutation's `brandKit` argument: every field a caller may
  set on a save, server-managed fields (`revision`, `isStarterKit`, the
  confirmed-asset timestamps, `deletedVariations`) excluded.
*/
export type SaveBrandKitPayload = Pick<BrandKit, "name" | "fonts" | "variations"> &
  Partial<
    Pick<
      BrandKit,
      | "sourceUrl"
      | "sourceImages"
      | "webFonts"
      | "logoUrl"
      | "logoVariants"
      | "faviconUrl"
      | "socialImageUrl"
      | "socialLinks"
      | "colors"
      | "toneOfVoice"
    >
  > & {
    emailDesignDoc?: BrandMachineEmailDesignDoc;
    imageStyleDoc?: BrandMachineImageStyleDoc;
  };

/*
  Shape a `BrandKit` into `saveBrandKit`'s argument (brand-kit-user-control):
  every field the mutation accepts, with every OPTIONAL field either present
  or genuinely absent from the object — never present with value `undefined`.

  WHY THIS MATTERS: Convex's object validator distinguishes a missing key
  from a key holding `undefined`, so `{ logoUrl: kit.logoUrl }` where
  `kit.logoUrl` is `undefined` is a validation error the mutation rejects,
  not a no-op. Three call sites now build this exact payload (the brand kit
  panel's own save, and the brand-first onboarding gate's URL-scrape save
  and archetype save) — one shaping function is what keeps them from
  drifting on which fields that guard covers.
*/
export function buildSaveBrandKitPayload(kit: BrandKit): SaveBrandKitPayload {
  const machineEmailDesignDoc: BrandMachineEmailDesignDoc | undefined =
    kit.emailDesignDoc !== undefined &&
    kit.emailDesignDoc.origin !== "user" &&
    kit.emailDesignDoc.userEditedAtMs === undefined
      ? { markdown: kit.emailDesignDoc.markdown, origin: kit.emailDesignDoc.origin }
      : undefined;
  const machineImageStyleDoc: BrandMachineImageStyleDoc | undefined =
    kit.imageStyleDoc !== undefined &&
    kit.imageStyleDoc.origin !== "user" &&
    kit.imageStyleDoc.userEditedAtMs === undefined
      ? { markdown: kit.imageStyleDoc.markdown, origin: kit.imageStyleDoc.origin }
      : undefined;
  return {
    name: kit.name,
    ...(kit.sourceUrl !== undefined ? { sourceUrl: kit.sourceUrl } : {}),
    ...(kit.sourceImages !== undefined ? { sourceImages: kit.sourceImages } : {}),
    fonts: kit.fonts,
    ...(kit.webFonts !== undefined ? { webFonts: kit.webFonts } : {}),
    ...(kit.logoUrl !== undefined ? { logoUrl: kit.logoUrl } : {}),
    ...(kit.logoVariants !== undefined ? { logoVariants: kit.logoVariants } : {}),
    ...(kit.faviconUrl !== undefined ? { faviconUrl: kit.faviconUrl } : {}),
    ...(kit.socialImageUrl !== undefined ? { socialImageUrl: kit.socialImageUrl } : {}),
    ...(kit.socialLinks !== undefined ? { socialLinks: kit.socialLinks } : {}),
    ...(kit.colors !== undefined ? { colors: kit.colors } : {}),
    ...(kit.toneOfVoice !== undefined ? { toneOfVoice: kit.toneOfVoice } : {}),
    /*
      User-owned prose is written only through updateBrandEmailDesignDoc. An
      ordinary whole-kit save omits it so an editor save cannot forge or
      replay the human provenance marker; the server-side reconciliation keeps
      the existing human document in place.
    */
    ...(machineEmailDesignDoc !== undefined ? { emailDesignDoc: machineEmailDesignDoc } : {}),
    ...(machineImageStyleDoc !== undefined ? { imageStyleDoc: machineImageStyleDoc } : {}),
    variations: kit.variations,
  };
}

/*
  ---------------------------------------------------------------------------
  Contrast (WCAG 2.x)
  ---------------------------------------------------------------------------
*/

/**
 * The primitives this section is built on — {@link parseHexColor} and
 * {@link getRelativeLuminance} — live in brand-kit-extraction/color-utils.ts
 * and are imported, not re-implemented. They used to exist twice, and contrast
 * now has three independent consumers (this file's kit validation, the theme
 * repair pass in brand-kit-extraction/expand-variations.ts, and the
 * `low-contrast-edit` critique in suggestions/contrast.ts), so a second copy
 * would let a formula or threshold change reach one of them and not the others.
 */

/*
  WCAG contrast ratio between two hex colors (1–21). Returns null when either
  color is not parseable hex (brand kits should stick to hex).
*/
export function getContrastRatio({
  foreground,
  background,
}: {
  foreground: string;
  background: string;
}): number | null {
  return getWcagContrastRatio({ foreground, background });
}

/*
  The fg/bg pairings a variation must keep legible (WCAG AA, ≥ 4.5:1).
*/
export function getVariationContrastPairs(variation: ThemeVariation): {
  label: string;
  foreground: string;
  background: string;
  ratio: number | null;
}[] {
  const { globals } = variation;
  const pairs = [
    { label: "paragraph on content", foreground: globals.paragraphTextColor, background: globals.contentBackgroundColor },
    { label: "heading 1 on content", foreground: globals.heading1TextColor, background: globals.contentBackgroundColor },
    { label: "heading 2 on content", foreground: globals.heading2TextColor, background: globals.contentBackgroundColor },
    { label: "heading 3 on content", foreground: globals.heading3TextColor, background: globals.contentBackgroundColor },
    { label: "link on content", foreground: globals.linkTextColor, background: globals.contentBackgroundColor },
    { label: "button label on button", foreground: globals.buttonTextColor, background: globals.buttonBackgroundColor },
  ];
  return pairs.map((pair) => ({
    ...pair,
    ratio: getContrastRatio({ foreground: pair.foreground, background: pair.background }),
  }));
}

/** Minimum contrast every pairing in {@link getVariationContrastPairs} must hit. */
export const MIN_THEME_CONTRAST_RATIO = 4.5;

/*
  ---------------------------------------------------------------------------
  Whole-kit validation (shared by the Convex saveBrandKit guard and dev checks)
  ---------------------------------------------------------------------------
*/

/*
  Upper bound on variations per kit (the pipeline emits 3–4; keep it bounded).
*/
export const MAX_BRAND_KIT_VARIATIONS = 8;

/*
  Every GlobalStyles key — a variation's payload must define all of them (completeness invariant above).
*/
const REQUIRED_GLOBAL_KEYS = Object.keys(DEFAULT_GLOBAL_STYLES) as (keyof Required<GlobalStyles>)[];

/*
  All the reasons a brand kit violates its contract, as human-readable
  messages (empty array = valid): non-empty name/font stacks, 1..8 variations
  with unique non-empty ids, COMPLETE globals payloads (applyTheme replaces
  `root.properties.globals` wholesale), and WCAG-AA contrast on every guarded
  pairing. This is the single validation implementation: the module-load
  guard below runs it against the mock, and convex/brandKits.ts runs it
  server-side so a failing kit is NEVER stored.
*/
export function getBrandKitValidationErrors(brandKit: BrandKit): string[] {
  const errors: string[] = [];
  if (brandKit.name.trim().length === 0) {
    errors.push("The brand kit needs a non-empty name.");
  }
  if (brandKit.fonts.heading.trim().length === 0) {
    errors.push("The heading font stack must not be empty.");
  }
  if (brandKit.fonts.body.trim().length === 0) {
    errors.push("The body font stack must not be empty.");
  }
  errors.push(...getBrandWebFontsValidationErrors(brandKit.webFonts));
  errors.push(
    ...getBrandSourceEvidenceValidationErrors({
      sourceImages: brandKit.sourceImages,
      sourceScreenshot: brandKit.sourceScreenshot,
    }),
  );
  /*
    COUNTED ON THE LIVE SET, checked on all of them. A soft-deleted variation
    is not a theme this kit has, so it must not fill a slot in the cap and must
    not satisfy "at least one" — but its payload is still stored and can still
    be restored, so completeness and contrast below run over every row.
  */
  const liveVariations = getLiveThemeVariations(brandKit.variations);
  if (liveVariations.length === 0) {
    errors.push("The brand kit needs at least one theme variation.");
  }
  if (liveVariations.length > MAX_BRAND_KIT_VARIATIONS) {
    errors.push(
      `The brand kit has ${liveVariations.length} variations; the maximum is ${MAX_BRAND_KIT_VARIATIONS}.`,
    );
  }
  const seenVariationIds = new Set<string>();
  for (const variation of brandKit.variations) {
    if (variation.id.trim().length === 0 || variation.name.trim().length === 0) {
      errors.push("Every variation needs a non-empty id and name.");
    }
    if (seenVariationIds.has(variation.id)) {
      errors.push(`Duplicate variation id "${variation.id}".`);
    }
    seenVariationIds.add(variation.id);
    const missingKeys = REQUIRED_GLOBAL_KEYS.filter((key) => variation.globals[key] === undefined);
    if (missingKeys.length > 0) {
      errors.push(
        `Variation "${variation.id}" is missing globals: ${missingKeys.join(", ")}. ` +
          "Every variation must be a complete payload (applyTheme replaces globals wholesale).",
      );
      continue; /* Contrast pairs would read undefined colors — report the real problem only. */
    }
    for (const pair of getVariationContrastPairs(variation)) {
      if (pair.ratio === null || pair.ratio < MIN_THEME_CONTRAST_RATIO) {
        errors.push(
          `Variation "${variation.id}" fails contrast: ${pair.label} is ` +
            `${pair.ratio?.toFixed(2) ?? "unparseable"} (needs ≥ ${MIN_THEME_CONTRAST_RATIO}) — ` +
            `${pair.foreground} on ${pair.background}.`,
        );
      }
    }
  }
  errors.push(...getBrandColorsValidationErrors(brandKit.colors));
  errors.push(...getToneOfVoiceValidationErrors(brandKit.toneOfVoice));
  errors.push(...getEmailDesignDocValidationErrors(brandKit.emailDesignDoc));
  errors.push(...getImageStyleDocValidationErrors(brandKit.imageStyleDoc));
  return errors;
}

/*
  Hard bounds for source-page visual evidence. Persisted images are URLs only;
  the transient screenshot still has a byte cap so generation cannot grow its
  response without limit.
*/
export function getBrandSourceEvidenceValidationErrors({
  sourceImages,
  sourceScreenshot,
}: {
  sourceImages: BrandSourceImage[] | undefined;
  sourceScreenshot: BrandSourceScreenshot | undefined;
}): string[] {
  const errors: string[] = [];
  if ((sourceImages?.length ?? 0) > MAX_BRAND_SOURCE_IMAGES) {
    errors.push(`A brand kit can keep up to ${MAX_BRAND_SOURCE_IMAGES} representative images.`);
  }
  const seenUrls = new Set<string>();
  for (const image of sourceImages ?? []) {
    let isPublicWebUrl = false;
    try {
      const parsed = new URL(image.url);
      isPublicWebUrl = parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      isPublicWebUrl = false;
    }
    if (!isPublicWebUrl) {
      errors.push(`Representative image "${image.url}" must use an http or https URL.`);
    }
    if (seenUrls.has(image.url)) {
      errors.push(`Duplicate representative image URL "${image.url}".`);
    }
    seenUrls.add(image.url);
    if ((image.width ?? 1) <= 0 || (image.height ?? 1) <= 0) {
      errors.push("Representative image dimensions must be positive when provided.");
    }
  }
  if (
    sourceScreenshot !== undefined &&
    sourceScreenshot.byteLength > MAX_BRAND_SOURCE_SCREENSHOT_BYTES
  ) {
    errors.push(
      `The source screenshot can be up to ${MAX_BRAND_SOURCE_SCREENSHOT_BYTES} bytes.`,
    );
  }
  return errors;
}

/*
  ---------------------------------------------------------------------------
  Authored colors — the palette a human curates (brand-kit-user-control §3)
  ---------------------------------------------------------------------------
*/

/*
  Upper bound on authored colors per kit. Deliberately NOT the owner's 2+2+2:
  the counts are a shape the scrape TARGETS, not a cardinality it pads to
  (§3.3). A monochrome brand gets three colors and no empty slots; a rainbow
  brand gets its accents. The cap keeps the panel, the picker row and the
  agent prompt bounded.
*/
export const MAX_BRAND_COLORS = 12;

/*
  How many colors per category the scrape aims for before it stops.
*/
export const TARGET_COLORS_PER_CATEGORY = 2;

/*
  Longest name a human (or the agent) may give a color.
*/
export const MAX_BRAND_COLOR_NAME_LENGTH = 24;

/*
  The three categories in panel display order (labeled groups, top to bottom).
*/
export const BRAND_COLOR_CATEGORIES: readonly BrandColorCategory[] = [
  "primary",
  "secondary",
  "accent",
];

/*
  User-facing category names — never render the raw keys.
*/
export const BRAND_COLOR_CATEGORY_LABELS: Record<BrandColorCategory, string> = {
  primary: "Primary",
  secondary: "Secondary",
  accent: "Accent",
};

/*
  Category order for the PICKER row (as opposed to the panel): primaries and
  accents lead, because the row is capped at 4 and those are the colors a
  person reaches for. The panel still groups primary → secondary → accent.
*/
const PICKER_CATEGORY_ORDER: readonly BrandColorCategory[] = ["primary", "accent", "secondary"];

/*
  Hard (blocking) problems with an authored palette. Empty array = valid.
*/
export function getBrandColorsValidationErrors(colors: BrandColor[] | undefined): string[] {
  if (colors === undefined) {
    return [];
  }
  const errors: string[] = [];
  if (colors.length > MAX_BRAND_COLORS) {
    errors.push(`A brand kit can hold ${MAX_BRAND_COLORS} colors; this one has ${colors.length}.`);
  }
  const seenIds = new Set<string>();
  for (const color of colors) {
    if (color.id.trim().length === 0) {
      errors.push("Every brand color needs an id.");
    } else if (seenIds.has(color.id)) {
      errors.push(`Duplicate brand color id "${color.id}".`);
    }
    seenIds.add(color.id);
    if (normalizeHexColor(color.hex) === null) {
      errors.push(`"${color.hex}" isn't a color we can read — use a hex value like #ffc400.`);
    }
    if (color.name.trim().length === 0) {
      errors.push("Every brand color needs a name.");
    }
    if (color.name.length > MAX_BRAND_COLOR_NAME_LENGTH) {
      errors.push(
        `Color names can be up to ${MAX_BRAND_COLOR_NAME_LENGTH} characters — "${color.name}" is longer.`,
      );
    }
  }
  return errors;
}

/*
  Longest freeform voice guidance we store (and hand to the model).
*/
export const MAX_VOICE_GUIDANCE_LENGTH = 400;
export const MAX_BRAND_NOTES_LENGTH = 4000;
/*
  At most this many descriptors / avoid-words (a chore beyond that).
*/
export const MAX_VOICE_DESCRIPTORS = 3;
export const MAX_VOICE_AVOID_WORDS = 12;

/*
  Hard (blocking) problems with a tone-of-voice payload.
*/
export function getToneOfVoiceValidationErrors(tone: BrandToneOfVoice | undefined): string[] {
  if (tone === undefined) {
    return [];
  }
  const errors: string[] = [];
  if (tone.descriptors.length > MAX_VOICE_DESCRIPTORS) {
    errors.push(`Keep tone of voice to ${MAX_VOICE_DESCRIPTORS} descriptors or fewer.`);
  }
  if ((tone.guidance ?? "").length > MAX_VOICE_GUIDANCE_LENGTH) {
    errors.push(`Voice guidance can be up to ${MAX_VOICE_GUIDANCE_LENGTH} characters.`);
  }
  if ((tone.avoid ?? []).length > MAX_VOICE_AVOID_WORDS) {
    errors.push(`Keep the "avoid" list to ${MAX_VOICE_AVOID_WORDS} entries or fewer.`);
  }
  return errors;
}

/*
  Longest email-design.md we store (and hand to the model). Matches the ~16k
  budget an author needs for the 7-section guidance doc while capping the
  per-request context this adds outside the cached prefix.
*/
export const MAX_EMAIL_DESIGN_DOC_LENGTH = 16000;

/*
  Hard (blocking) problems with an email-design.md payload.
*/
export function getEmailDesignDocValidationErrors(
  doc: BrandEmailDesignDoc | undefined,
): string[] {
  if (doc === undefined) {
    return [];
  }
  if (doc.markdown.trim().length === 0) {
    return ["Email design guidance must not be empty."];
  }
  if (doc.markdown.length > MAX_EMAIL_DESIGN_DOC_LENGTH) {
    return [`Email design guidance can be up to ${MAX_EMAIL_DESIGN_DOC_LENGTH} characters.`];
  }
  return [];
}

/*
  Hard (blocking) problems with an image-style.md payload.
*/
export function getImageStyleDocValidationErrors(
  doc: BrandImageStyleDoc | undefined,
): string[] {
  if (doc === undefined) {
    return [];
  }
  if (doc.markdown.trim().length === 0) {
    return ["Image style guidance must not be empty."];
  }
  if (doc.markdown.length > MAX_IMAGE_STYLE_DOC_LENGTH) {
    return [`Image style guidance can be up to ${MAX_IMAGE_STYLE_DOC_LENGTH} characters.`];
  }
  return [];
}

/*
  Prefix noise stripped when deriving a name from a CSS custom property:
  `--ui-accent-1` is the site calling it "accent 1", not "ui accent 1".
*/
const COLOR_VARIABLE_NOISE_WORDS = new Set([
  "ui",
  "color",
  "colour",
  "c",
  "clr",
  "theme",
  "brand",
  "token",
  "palette",
  "var",
  "global",
  "ds",
]);

/*
  A human-meaningful name derived from the CSS custom property a color was
  declared as — the owner's `--banana` → "Banana" (§3.4, rung 1). Honest and
  boring: it names the color what the site itself called it. Returns null
  when nothing meaningful survives (`--c-4`, `--x`).
*/
export function deriveColorNameFromVariable(variableName: string): string | null {
  const words = variableName
    .replace(/^-+/, "")
    .split(/[-_]+/)
    .map((word) => word.trim().toLowerCase())
    .filter((word) => word.length > 0);
  /*
    Leading noise words only: "--ui-accent" loses "ui"; "--brand" keeps
    "brand" rather than deriving nothing at all.
  */
  let start = 0;
  while (start < words.length - 1 && COLOR_VARIABLE_NOISE_WORDS.has(words[start]!)) {
    start += 1;
  }
  const meaningful = words.slice(start).filter((word) => !/^\d+$/.test(word) || words.length > 1);
  if (meaningful.length === 0) {
    return null;
  }
  /*
    A name that is only digits or a single letter says nothing.
  */
  const isMeaningless = meaningful.every((word) => /^\d+$/.test(word) || word.length < 2);
  if (isMeaningless) {
    return null;
  }
  const name = meaningful
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  return name.slice(0, MAX_BRAND_COLOR_NAME_LENGTH);
}

/*
  Hue buckets for the last-resort deterministic name.
*/
const HUE_NAMES: ReadonlyArray<{ maxDegrees: number; name: string }> = [
  { maxDegrees: 15, name: "Red" },
  { maxDegrees: 45, name: "Orange" },
  { maxDegrees: 70, name: "Yellow" },
  { maxDegrees: 100, name: "Lime" },
  { maxDegrees: 160, name: "Green" },
  { maxDegrees: 200, name: "Teal" },
  { maxDegrees: 250, name: "Blue" },
  { maxDegrees: 280, name: "Indigo" },
  { maxDegrees: 320, name: "Violet" },
  { maxDegrees: 345, name: "Pink" },
  { maxDegrees: 360, name: "Red" },
];

/*
  A plain description of the color itself ("Deep Navy" territory: "Deep Blue",
  "Pale Yellow", "Charcoal") — the final fallback when there is no declared
  variable name and no model-proposed name. Never invents brand mythology:
  it describes what the color IS.
*/
export function describeHexColor(hex: string): string {
  const rgb = parseHexColor(hex);
  if (rgb === null) {
    return "Brand color";
  }
  const [red, green, blue] = rgb.map((channel) => channel / 255) as [number, number, number];
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  const chroma = max - min;
  if (chroma < 0.08) {
    if (lightness > 0.9) return "Off White";
    if (lightness > 0.65) return "Light Gray";
    if (lightness > 0.35) return "Gray";
    if (lightness > 0.12) return "Charcoal";
    return "Near Black";
  }
  let hue: number;
  if (max === red) {
    hue = ((green - blue) / chroma) % 6;
  } else if (max === green) {
    hue = (blue - red) / chroma + 2;
  } else {
    hue = (red - green) / chroma + 4;
  }
  const degrees = ((hue * 60) % 360 + 360) % 360;
  const hueName = HUE_NAMES.find(({ maxDegrees }) => degrees <= maxDegrees)?.name ?? "Blue";
  if (lightness > 0.78) return `Pale ${hueName}`;
  if (lightness > 0.6) return `Light ${hueName}`;
  if (lightness < 0.22) return `Deep ${hueName}`;
  if (lightness < 0.4) return `Dark ${hueName}`;
  return hueName;
}

/*
  The name a scraped color should carry, in the spec's order of preference
  (§3.4): the model's proposal (which the prompt constrains to the declared
  variable name or a plain color description) → the deterministic derivation
  from the CSS custom property → a description of the color itself. There is
  always a name; a human can always overwrite it.
*/
export function resolveBrandColorName({
  proposedName,
  variableName,
  hex,
}: {
  proposedName?: string;
  variableName?: string;
  hex: string;
}): string {
  const trimmedProposal = (proposedName ?? "").trim();
  if (trimmedProposal.length > 0) {
    return trimmedProposal.slice(0, MAX_BRAND_COLOR_NAME_LENGTH);
  }
  const derived = variableName === undefined ? null : deriveColorNameFromVariable(variableName);
  return derived ?? describeHexColor(hex);
}

/*
  Authored colors in panel order: category group, then orderIndex.
*/
export function sortBrandColorsForDisplay(colors: BrandColor[]): BrandColor[] {
  return [...colors].sort((a, b) => {
    const categoryDelta =
      BRAND_COLOR_CATEGORIES.indexOf(a.category) - BRAND_COLOR_CATEGORIES.indexOf(b.category);
    return categoryDelta !== 0 ? categoryDelta : a.orderIndex - b.orderIndex;
  });
}

/*
  ---------------------------------------------------------------------------
  Generate-route contract (POST /api/brand-kit/generate)
  ---------------------------------------------------------------------------
*/

/*
  The response shape of POST /api/brand-kit/generate ({ url } in): the
  website-scraper pipeline returns a validated, contrast-guarded kit or a
  FRIENDLY, user-displayable failure message. The brand kit panel codes
  against exactly this union.
*/
export type BrandKitGenerateResult =
  | { isOk: true; brandKit: BrandKit }
  | { isOk: false; message: string };

/*
  ---------------------------------------------------------------------------
  Brand assets in documents (logo + social card)
  ---------------------------------------------------------------------------
*/

/*
  The two brand-kit asset kinds that can enter documents.
*/
export type BrandKitAssetKind = "logo" | "socialCard";

/*
  THE read for brand assets anywhere that writes into documents: drafts, the
  agent's brand context and image fill, the section gallery's image pool,
  click-to-add and drag logo blocks, and brand propagation of role "logo"
  images.

  History: this used to be a CONFIRMED-only gate (owner decision 4). A scraped
  logo stayed a "suggestion" until a person pressed Confirm, out of caution
  about two things: a third-party hotlink entering an email, and a wrong
  image (another brand's logo, a broken URL) being used. In practice the
  click left every new draft with a grey "Your logo" placeholder, so the
  owner dropped it (2026-12): the scan's own checks are the safety, and no
  human click is needed.

  What still keeps a bad image out:
  - Every scraped logo and social card passed the scan's URL guard and its
    render check (verify-image-url) before the kit was saved; one that failed
    is never stored, so it can never be returned here.
  - The scan rehosts both into Convex storage as soon as it saves the kit
    (lib/brand-kit-extraction/rehost-brand-asset), through the same SSRF
    rails, image allowlist, size cap and SVG script check the confirm route
    always used. Kits saved any other way are rehosted the next time the
    owner opens Flock (useAutoSaveBrandAssets). Once rehosted, the asset's
    `*ConfirmedAtMs` is set and its URL is our durable storage URL.
  - Until that rehost lands, an existing kit's asset is used straight from
    its public https address (read-time fallback, so kits saved before this
    change start using their logo with no migration). Anything else stays
    out until it is rehosted: inline `data:` URIs (email clients strip them),
    plain http (mixed content) and private or internal hosts.
*/
export function getBrandAssetUrlForDocuments({
  brandKit,
  kind,
}: {
  brandKit: Pick<
    BrandKit,
    "logoUrl" | "logoConfirmedAtMs" | "socialImageUrl" | "socialImageConfirmedAtMs"
  > &
    Partial<Pick<BrandKit, "logoVariants">>;
  kind: BrandKitAssetKind;
}): string | null {
  if (kind === "logo") {
    return listBrandLogoCandidatesForDocuments({ brandKit })[0]?.url ?? null;
  }
  const url = brandKit.socialImageUrl;
  if (url === undefined) {
    return null;
  }
  if (isBrandAssetSaved({ brandKit, kind })) {
    return url;
  }
  return isPublicHttpsImageAddress(url) ? url : null;
}

/*
  Every logo a document may use, best first, from what the scan stored.

  The kit's own logo leads (the durable storage copy once rehosted). When it
  is not usable (a favicon-class .ico file, or not a public https address) the
  next candidate leads instead, so a kit whose scraped logo is an empty
  favicon still gets its real logo from the variants. After the leader:
  full-logo variants (SVG before PNG before other raster), then marks. Site
  icons and .ico files are never candidates: they are tiny and blur at logo
  size. `background` rides along so a caller can pick the variant that reads
  on the band it sits on.

  Variants are the site's own public https addresses, not storage copies:
  they enter a document the way the kit's logo did before it was rehosted.
*/
export function listBrandLogoCandidatesForDocuments({
  brandKit,
}: {
  brandKit: Pick<BrandKit, "logoUrl" | "logoConfirmedAtMs"> & Partial<Pick<BrandKit, "logoVariants">>;
}): LogoCandidate[] {
  const variants = brandKit.logoVariants ?? [];
  const toCandidate = ({
    url,
    background,
    isMark,
  }: {
    url: string;
    background: "light" | "dark" | undefined;
    isMark: boolean;
  }): LogoCandidate => ({
    url,
    ...(background === undefined ? {} : { background }),
    ...(isMark ? { isMark } : {}),
  });
  const candidates: LogoCandidate[] = [];
  const primaryUrl = brandKit.logoUrl;
  if (primaryUrl !== undefined) {
    const isSaved = brandKit.logoConfirmedAtMs !== undefined;
    if (isSaved || (!isFaviconClassUrl(primaryUrl) && isPublicHttpsImageAddress(primaryUrl))) {
      /*
        Once rehosted the kit's logo is a storage copy, so the scan's note
        about it sits on the primary variant under the original address.
      */
      const evidence =
        variants.find((variant) => variant.url === primaryUrl) ??
        variants.find((variant) => variant.kind === "primary");
      candidates.push(toCandidate({ url: primaryUrl, background: evidence?.background, isMark: false }));
    }
  }
  const others = variants
    .filter(
      (variant) =>
        variant.url !== primaryUrl &&
        variant.kind !== "primary" &&
        variant.source !== "icon" &&
        !isFaviconClassUrl(variant.url) &&
        isPublicHttpsImageAddress(variant.url),
    )
    .map((variant) => toCandidate({ url: variant.url, background: variant.background, isMark: variant.kind === "mark" }));
  const ranked = [...others].sort(
    (first, second) =>
      Number(first.isMark === true) - Number(second.isMark === true) ||
      getLogoFormatRank(first.url) - getLogoFormatRank(second.url),
  );
  const seenUrls = new Set<string>();
  return [...candidates, ...ranked].filter((candidate) => {
    if (seenUrls.has(candidate.url)) {
      return false;
    }
    seenUrls.add(candidate.url);
    return true;
  });
}

/*
  True once the asset has been copied into Flock's storage (its URL is then
  our durable serving URL rather than the site's).
*/
export function isBrandAssetSaved({
  brandKit,
  kind,
}: {
  brandKit: Pick<BrandKit, "logoUrl" | "logoConfirmedAtMs" | "socialImageUrl" | "socialImageConfirmedAtMs">;
  kind: BrandKitAssetKind;
}): boolean {
  return kind === "logo"
    ? brandKit.logoConfirmedAtMs !== undefined && brandKit.logoUrl !== undefined
    : brandKit.socialImageConfirmedAtMs !== undefined && brandKit.socialImageUrl !== undefined;
}

function isPublicHttpsImageAddress(url: string): boolean {
  if (!url.startsWith("https://")) {
    return false;
  }
  const validated = validateBrandAssetUrl(url);
  return validated.isValid;
}

/*
  ---------------------------------------------------------------------------
  Brand color palette (color-picker swatches)
  ---------------------------------------------------------------------------
*/

/*
  One clickable brand swatch: a normalized color + its user-facing name.
*/
export interface BrandPaletteSwatch {
  /*
    Normalized #rrggbb.
  */
  color: string;
  /*
    Tooltip label, e.g. "Accent — Midnight".
  */
  label: string;
}

/*
  Small on purpose (owner, item 24, then the unified picker): "only the
  confirmed main colors from a brand", like Target's red and white.
*/
export const MAX_BRAND_PALETTE_SWATCHES = 4;

/*
  How many of each authored category make the picker's core row: every
  primary (the scrape targets two), the lead accent and the lead supporting
  neutral (usually the white or cream surface). The rest stay one click
  away under "All brand colors".
*/
const CORE_SWATCHES_PER_CATEGORY: Record<BrandColorCategory, number> = {
  primary: 2,
  accent: 1,
  secondary: 1,
};

/*
  Which globals carry brand color, with a PROMINENCE weight: the roles a
  brand's primary colors occupy (accent/link/heading) rank far above
  chrome-ish roles (divider, button label). Labels are user-facing tooltip
  words. Frequency does the rest — a color repeated across variations and
  roles accumulates weight.
*/
const PALETTE_ROLES: ReadonlyArray<{ key: keyof GlobalStyles; label: string; weight: number }> = [
  { key: "buttonBackgroundColor", label: "Accent", weight: 5 },
  { key: "linkTextColor", label: "Link", weight: 4 },
  { key: "heading1TextColor", label: "Heading text", weight: 3 },
  { key: "heading2TextColor", label: "Heading text", weight: 2 },
  { key: "heading3TextColor", label: "Heading text", weight: 2 },
  { key: "paragraphTextColor", label: "Body text", weight: 2 },
  { key: "contentBackgroundColor", label: "Content background", weight: 2 },
  { key: "emailBackgroundColor", label: "Email background", weight: 1.5 },
  { key: "buttonTextColor", label: "Button text", weight: 1 },
  { key: "buttonBorderColor", label: "Button border", weight: 0.5 },
  { key: "dividerColor", label: "Divider", weight: 0.5 },
];

/*
  Two colors closer than this (RGB Euclidean distance) are near-duplicates —
  tints of the same brand color, not distinct palette entries. 36 merges
  near-black navies with near-blacks and off-whites with whites while
  keeping genuinely different hues apart.
*/
const NEAR_DUPLICATE_RGB_DISTANCE = 36;

/*
  Normalize any hex form to #rrggbb, or null for non-hex values.
*/
function normalizeHexColor(color: string): string | null {
  const rgb = parseHexColor(color);
  if (rgb === null) {
    return null;
  }
  return `#${rgb.map((component) => component.toString(16).padStart(2, "0")).join("")}`;
}

function getRgbDistance(colorA: string, colorB: string): number {
  const rgbA = parseHexColor(colorA);
  const rgbB = parseHexColor(colorB);
  if (rgbA === null || rgbB === null) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.hypot(rgbA[0] - rgbB[0], rgbA[1] - rgbB[1], rgbA[2] - rgbB[2]);
}

interface ScoredPaletteColor {
  color: string;
  label: string;
  /*
    Prominence: sum of role weights across every occurrence in the kit.
  */
  score: number;
  /*
    Weight of the occurrence that named this color (labels follow rank).
  */
  labelWeight: number;
}

/**
 * The kit's palette as clickable, labeled swatches — the "Brand colors" row
 * inside the color-picker popover.
 *
 * READ RULE (brand-kit-user-control §3.2, tightened for the unified
 * picker): when the kit carries an AUTHORED palette (`colors[]`), the row is
 * drawn from it alone, with its human names, but only its CORE: up to two
 * primaries, the lead accent and the lead secondary, in that order, with
 * look-alike tints merged into the stronger entry. The owner found ten
 * scraped colors, several nearly identical, too many to pick from; the full
 * palette stays available through {@link getAllBrandKitSwatches}. Kits
 * without an authored palette (legacy rows, the mock) fall through to the
 * derivation below, so nothing needs migrating.
 *
 * The derived path, unchanged:
 * 1. The SIGNATURE ACCENT (first variation's button background — where the
 *    scraper's accentColor lands) is always first.
 * 2. Everything else ranks by prominence: role weight × frequency across
 *    every variation's globals.
 * 3. Near-duplicate tints (small RGB distance) merge into the stronger
 *    color rather than crowding the row.
 * 4. Capped at {@link MAX_BRAND_PALETTE_SWATCHES}.
 */
export function getBrandKitPalette(brandKit: BrandKit): BrandPaletteSwatch[] {
  const authoredColors = brandKit.colors ?? [];
  if (authoredColors.length > 0) {
    const takenByCategory = new Map<BrandColorCategory, number>();
    const kept: BrandPaletteSwatch[] = [];
    const ordered = [...authoredColors].sort((a, b) => {
      const categoryDelta =
        PICKER_CATEGORY_ORDER.indexOf(a.category) - PICKER_CATEGORY_ORDER.indexOf(b.category);
      return categoryDelta !== 0 ? categoryDelta : a.orderIndex - b.orderIndex;
    });
    for (const color of ordered) {
      if (kept.length >= MAX_BRAND_PALETTE_SWATCHES) {
        break;
      }
      const normalized = normalizeHexColor(color.hex);
      if (normalized === null) {
        continue;
      }
      const taken = takenByCategory.get(color.category) ?? 0;
      if (taken >= CORE_SWATCHES_PER_CATEGORY[color.category]) {
        continue;
      }
      const isNearDuplicate = kept.some(
        (keptSwatch) => getRgbDistance(keptSwatch.color, normalized) < NEAR_DUPLICATE_RGB_DISTANCE,
      );
      if (isNearDuplicate) {
        continue;
      }
      takenByCategory.set(color.category, taken + 1);
      kept.push({ color: normalized, label: color.name });
    }
    return kept;
  }

  /*
    1. Score every occurrence.
  */
  const scoredByColor = new Map<string, ScoredPaletteColor>();
  for (const variation of brandKit.variations) {
    for (const { key, label, weight } of PALETTE_ROLES) {
      const rawValue = variation.globals[key];
      if (typeof rawValue !== "string") {
        continue;
      }
      const color = normalizeHexColor(rawValue);
      if (color === null) {
        continue;
      }
      const existing = scoredByColor.get(color);
      if (existing === undefined) {
        scoredByColor.set(color, {
          color,
          label: `${label} — ${variation.name}`,
          score: weight,
          labelWeight: weight,
        });
      } else {
        existing.score += weight;
        if (weight > existing.labelWeight) {
          existing.label = `${label} — ${variation.name}`;
          existing.labelWeight = weight;
        }
      }
    }
  }

  /*
    2. The signature accent pins the front of the ranking.
  */
  const firstVariation = brandKit.variations[0];
  const signatureAccent =
    firstVariation === undefined ||
    typeof firstVariation.globals.buttonBackgroundColor !== "string"
      ? null
      : normalizeHexColor(firstVariation.globals.buttonBackgroundColor);

  const ranked = [...scoredByColor.values()].sort((a, b) => {
    if (a.color === signatureAccent) return -1;
    if (b.color === signatureAccent) return 1;
    return b.score - a.score;
  });

  /*
    3. Greedy near-duplicate clustering: walking in rank order, a color too
       close to an already-kept one is a tint of it — skipped.
  */
  const kept: ScoredPaletteColor[] = [];
  for (const candidate of ranked) {
    if (kept.length >= MAX_BRAND_PALETTE_SWATCHES) {
      break;
    }
    const isNearDuplicate = kept.some(
      ({ color }) => getRgbDistance(color, candidate.color) < NEAR_DUPLICATE_RGB_DISTANCE,
    );
    if (!isNearDuplicate) {
      kept.push(candidate);
    }
  }
  return kept.map(({ color, label }) => ({ color, label }));
}

/**
 * Every brand color, for the picker's "All brand colors" disclosure: the
 * authored palette in panel order (no merging, no cap beyond the kit's own),
 * or the derived palette for kits without one. Deduped by exact hex.
 */
export function getAllBrandKitSwatches(brandKit: BrandKit): BrandPaletteSwatch[] {
  const authoredColors = brandKit.colors ?? [];
  if (authoredColors.length === 0) {
    return getBrandKitPalette(brandKit);
  }
  const seen = new Set<string>();
  return sortBrandColorsForDisplay(authoredColors).flatMap((color) => {
    const normalized = normalizeHexColor(color.hex);
    if (normalized === null || seen.has(normalized)) {
      return [];
    }
    seen.add(normalized);
    return [{ color: normalized, label: color.name }];
  });
}

/*
  ---------------------------------------------------------------------------
  Current-theme detection
  ---------------------------------------------------------------------------
*/

/*
  Stable serialization of a globals object (defined keys only, sorted).
*/
function serializeGlobals(globals: GlobalStyles | undefined): string {
  if (globals === undefined) {
    return "{}";
  }
  const entries = Object.entries(globals)
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return JSON.stringify(entries);
}

/*
  Exact-match equality between two globals payloads (order-insensitive,
  undefined-valued keys ignored). Used to decide which variation — if any —
  the document currently matches: `applyTheme` writes the variation's payload
  verbatim, so the doc matches until any global is edited away from it.
*/
export function areGlobalsEqual({
  a,
  b,
}: {
  a: GlobalStyles | undefined;
  b: GlobalStyles | undefined;
}): boolean {
  return serializeGlobals(a) === serializeGlobals(b);
}

/*
  The variation a document's raw globals exactly match, or null ("Custom").

  LIVE ONLY. A draft still rendering a deleted theme's payload byte for byte
  keeps rendering it — deletion never touches a document — but it stops being
  an INSTANCE of that theme, because the theme is gone. Matching it here would
  put a deleted theme back on the dropdown's trigger label and back in
  `pickTargetVariation`, which is precisely the unlink this is supposed to be.
*/
export function findMatchingVariation({
  brandKit,
  globals,
}: {
  brandKit: BrandKit;
  globals: GlobalStyles | undefined;
}): ThemeVariation | null {
  return (
    getLiveThemeVariations(brandKit.variations).find((variation) =>
      areGlobalsEqual({ a: globals, b: variation.globals }),
    ) ?? null
  );
}

/*
  ---------------------------------------------------------------------------
  Mock brand kit (stands in for pipeline output — see contract above)
  ---------------------------------------------------------------------------
*/

const SANS_STACK = "Helvetica, Arial, sans-serif";
/*
  Characterful display sans for headings: Avenir Next where it ships (Apple
  Mail, iOS), plain Helvetica / Arial everywhere else.
*/
const DISPLAY_SANS_STACK = "'Avenir Next', Avenir, 'Helvetica Neue', Helvetica, Arial, sans-serif";

/*
  Layout + spacing keys every variation shares (renderer defaults — themes recolor, never reflow).
*/
const SHARED_LAYOUT = {
  contentWidth: 600,
  baseSpacing: 24,
  buttonBorderSize: 0,
  buttonHorizontalPadding: 24,
  buttonVerticalPadding: 12,
  imageBorderRadius: 0,
  heading1TextAlign: "left",
  heading2TextAlign: "left",
  heading3TextAlign: "left",
  paragraphTextAlign: "left",
} as const;

/*
  The mocked brand kit. Shaped exactly like future pipeline output; the
  variations are hand-tuned but obey the same contract the agent will.
*/
export const MOCK_BRAND_KIT: BrandKit = {
  name: "Flock Demo Brand",
  fonts: {
    heading: SANS_STACK,
    body: SANS_STACK,
  },
  variations: [
    {
      id: "classic-light",
      name: "Classic Light",
      globals: {
        ...SHARED_LAYOUT,
        emailBackgroundColor: "#eef1f6",
        contentBackgroundColor: "#ffffff",
        buttonBackgroundColor: "#3730a3",
        buttonTextColor: "#ffffff",
        buttonBorderRadius: 6,
        buttonBorderColor: "#3730a3",
        buttonFontFamily: SANS_STACK,
        heading1FontFamily: SANS_STACK,
        heading1TextColor: "#111827",
        heading2FontFamily: SANS_STACK,
        heading2TextColor: "#111827",
        heading3FontFamily: SANS_STACK,
        heading3TextColor: "#111827",
        paragraphFontFamily: SANS_STACK,
        paragraphTextColor: "#374151",
        linkTextColor: "#3730a3",
        dividerColor: "#e5e7eb",
      },
    },
    {
      id: "warm-sand",
      name: "Warm Sand",
      globals: {
        ...SHARED_LAYOUT,
        emailBackgroundColor: "#f1e8da",
        contentBackgroundColor: "#fdf9f2",
        buttonBackgroundColor: "#9a3412",
        buttonTextColor: "#ffffff",
        buttonBorderRadius: 999,
        buttonBorderColor: "#9a3412",
        buttonFontFamily: SANS_STACK,
        heading1FontFamily: DISPLAY_SANS_STACK,
        heading1TextColor: "#3d2c1e",
        heading2FontFamily: DISPLAY_SANS_STACK,
        heading2TextColor: "#3d2c1e",
        heading3FontFamily: DISPLAY_SANS_STACK,
        heading3TextColor: "#3d2c1e",
        paragraphFontFamily: SANS_STACK,
        paragraphTextColor: "#52402f",
        linkTextColor: "#9a3412",
        dividerColor: "#e4d5bf",
      },
    },
    {
      id: "midnight",
      name: "Midnight",
      globals: {
        ...SHARED_LAYOUT,
        emailBackgroundColor: "#0b1120",
        contentBackgroundColor: "#151c2c",
        buttonBackgroundColor: "#38bdf8",
        buttonTextColor: "#0b1120",
        buttonBorderRadius: 6,
        buttonBorderColor: "#38bdf8",
        buttonFontFamily: SANS_STACK,
        heading1FontFamily: SANS_STACK,
        heading1TextColor: "#f8fafc",
        heading2FontFamily: SANS_STACK,
        heading2TextColor: "#f8fafc",
        heading3FontFamily: SANS_STACK,
        heading3TextColor: "#f8fafc",
        paragraphFontFamily: SANS_STACK,
        paragraphTextColor: "#cbd5e1",
        linkTextColor: "#7dd3fc",
        dividerColor: "#2b3548",
      },
    },
    {
      id: "evergreen",
      name: "Evergreen",
      globals: {
        ...SHARED_LAYOUT,
        emailBackgroundColor: "#123f33",
        contentBackgroundColor: "#ffffff",
        buttonBackgroundColor: "#166534",
        buttonTextColor: "#ffffff",
        buttonBorderRadius: 4,
        buttonBorderColor: "#166534",
        buttonFontFamily: SANS_STACK,
        heading1FontFamily: DISPLAY_SANS_STACK,
        heading1TextColor: "#123f33",
        heading2FontFamily: DISPLAY_SANS_STACK,
        heading2TextColor: "#123f33",
        heading3FontFamily: DISPLAY_SANS_STACK,
        heading3TextColor: "#123f33",
        paragraphFontFamily: SANS_STACK,
        paragraphTextColor: "#2f4a41",
        linkTextColor: "#166534",
        dividerColor: "#d8e5df",
      },
    },
  ],
};

/*
  Dev-time guard: the mock (and any kit swapped in during development) must
  honor the whole contract — completeness AND contrast. Computed, not
  eyeballed; same implementation the server enforces on save.
*/
if (process.env.NODE_ENV !== "production") {
  const mockKitErrors = getBrandKitValidationErrors(MOCK_BRAND_KIT);
  if (mockKitErrors.length > 0) {
    throw new Error(`MOCK_BRAND_KIT violates the brand kit contract:\n${mockKitErrors.join("\n")}`);
  }
}
