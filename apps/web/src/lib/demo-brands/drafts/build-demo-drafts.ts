import { fitDisplayHeadlineFontSize, isSafeBackgroundImageUrl, type GlobalStyles } from "@flock/email-sdk";
import { SOCIAL_PLATFORM_LABELS } from "@/lib/social-links";
import {
  buildFieldJournalCopy,
  buildFooterCopy,
  buildHeroLaunchCopy,
  buildSeasonSaleCopy,
  pickVoiceRegister,
  type CopyContext,
} from "./copy";
import {
  createDocumentBuilder,
  heading,
  paragraph,
  run,
  textDoc,
  type DocumentBuilder,
} from "./document-builder";
import { FOOTER_ORIGIN_LINE, UNSUBSCRIBE_HREF } from "./footer-lines";
import {
  buildPalette,
  buttonOn,
  getContrast,
  inksOn,
  MIN_BODY_CONTRAST,
  mixColors,
  type DemoPalette,
  type SurfaceInks,
} from "./palette";
import type { DemoBrandImage, DemoBrandImageRole, DemoBrandInput, DemoDraft, DemoDraftOptions } from "./types";

/*
  Turns a demo brand into three visually distinct, finished-looking campaign
  drafts for the landing canvas. Layout AND color treatment differ per draft,
  so no two share a skeleton:

    1. "Hero launch"   ONE WHITE GROUND. The headline is set on the full-bleed
                       hero photo under a scrim, then a 2-up product grid on
                       the same white, the CTA repeated, and a perks strip.
    2. "Field journal" CREAM GROUND, ONE BAND. Masthead, a left-aligned
                       display title, a studio note beside an arch- or
                       pill-cut photo, alternating chapters, and a single
                       deliberate band of the secondary color for a pull
                       quote at display size.
    3. "Season sale"   BOLD BANDS. Announcement strip, an oversized headline
                       answered by a photo, 3-up cards on a solid brand-color
                       band, the code at numeral size back on white, and a
                       footer inverted onto the brand's deepest color.

  Shared craft rules (pattern study, 2026-12-09): display headlines at about
  3x the 16px body with tight leading; eyebrows in tracked caps through
  textTransform; one action verb per draft, repeated, with secondary actions
  as text links; and surfaces that either stay one ground or change by a
  clear band, never a near-identical tint.

  Every text color is chosen against the surface it actually sits on
  (palette.inksOn), never inherited from a theme painted for another surface.

  Pure and deterministic: ids are seeded from the slug and draft index, and
  every color and font comes from the brand kit.
*/

/*
  Non-breaking spaces: plain runs of spaces collapse to one in HTML.
*/
const GAP = "     ";
const DOT_SEPARATOR = "  ·  ";

type DraftContext = {
  brand: DemoBrandInput;
  palette: DemoPalette;
  copy: CopyContext;
  register: ReturnType<typeof pickVoiceRegister>;
  contentWidth: number;
  logoSrc: string | null;
  siteUrl: string;
  resolveAsset: (src: string) => string;
  pickImages: (roles: DemoBrandImageRole[], slots: { count: number; skip?: number }) => DemoBrandImage[];
  pickProductShots: (slots: { count: number; skip?: number }) => ProductShot[];
};

/*
  A photo of one product and the name it goes by. Grids, cards and chapters
  caption and link a photo with its own shot's name, so the words under a
  picture always describe the picture.
*/
type ProductShot = { name: string; image: DemoBrandImage };

type DraftScope = { builder: DocumentBuilder; context: DraftContext };

function toKebab(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function withPeriod(sentence: string): string {
  const trimmed = sentence.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function resolveSiteUrl(brand: DemoBrandInput): string {
  if (brand.kit.sourceUrl !== undefined) {
    try {
      return new URL(brand.kit.sourceUrl).origin;
    } catch {
      /*
        Fall through to the placeholder.
      */
    }
  }
  return `https://example.com/${toKebab(brand.slug)}`;
}

function createAssetResolver(assetOrigin: string) {
  const origin = assetOrigin.replace(/\/+$/, "");
  return function resolveAsset(src: string): string {
    return src.startsWith("/") && !src.startsWith("//") ? `${origin}${src}` : src;
  };
}

function createImagePicker(images: DemoBrandImage[]) {
  /*
    Scene photos (heroes and lifestyle shots) of the preferred roles, in role
    order. Photos that show a named product are left to the product shots
    whenever another photo can fill the slot, so a product never appears
    both as a scene and in a grid. Never returns the same photo twice: a
    thin library fills fewer slots rather than repeating a picture (owner
    grading, 2026-12-09: "repeated images not great").
  */
  return function pickImages(
    roles: DemoBrandImageRole[],
    { count, skip = 0 }: { count: number; skip?: number },
  ) {
    const preferred = roles.flatMap((role) => images.filter((image) => image.role === role));
    const unnamed = preferred.filter((image) => image.label === undefined);
    const candidates = unnamed.length > 0 ? unnamed : preferred.length > 0 ? preferred : images;
    if (candidates.length === 0) {
      return [];
    }
    const rotated = [...candidates.slice(skip % candidates.length), ...candidates.slice(0, skip % candidates.length)];
    return rotated.slice(0, count);
  };
}

/*
  The brand's product shots: labelled photos first (product, then detail,
  then lifestyle shots of a named product), each named by its label. A
  brand without labels falls back to its product and detail photos, named
  from the product list.
*/
const PRODUCT_SHOT_ROLES: DemoBrandImageRole[] = ["product", "detail", "lifestyle", "hero"];

function listProductShots({ images, products }: { images: DemoBrandImage[]; products: string[] }): ProductShot[] {
  const labelled = PRODUCT_SHOT_ROLES.flatMap((role) =>
    images.filter((image) => image.role === role && image.label !== undefined),
  );
  if (labelled.length > 0) {
    return labelled.map((image) => ({ name: image.label ?? "", image }));
  }
  const productPhotos = (["product", "detail"] as const).flatMap((role) =>
    images.filter((image) => image.role === role),
  );
  return productPhotos.map((image, index) => ({ name: products[index % products.length], image }));
}

/*
  The product list with the photographed products first, in shot order, so
  copy that names product N talks about the product in shot N.
*/
function orderProductsByShots({ products, shots }: { products: string[]; shots: ProductShot[] }): string[] {
  const shotNames = shots.map((shot) => shot.name);
  return [...new Set([...shotNames, ...products])];
}

function buildContext(brand: DemoBrandInput, options: DemoDraftOptions): DraftContext {
  const palette = buildPalette(brand.kit);
  const resolveAsset = createAssetResolver(options.assetOrigin ?? "");
  const listedProducts = brand.products.length > 0 ? brand.products : [brand.name];
  const shots = listProductShots({ images: brand.images, products: listedProducts });
  const products = orderProductsByShots({ products: listedProducts, shots });
  return {
    brand,
    palette,
    copy: {
      name: brand.name,
      tagline: brand.tagline,
      products,
      slugCode: brand.slug.replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 6) || "SAVE",
    },
    register: pickVoiceRegister(brand.kit),
    contentWidth: palette.globals.contentWidth,
    logoSrc: brand.kit.logoUrl !== undefined ? resolveAsset(brand.kit.logoUrl) : null,
    siteUrl: resolveSiteUrl(brand),
    resolveAsset,
    pickImages: createImagePicker(brand.images),
    pickProductShots: ({ count, skip = 0 }) => shots.slice(skip, skip + count),
  };
}

function productHref(context: DraftContext, productName: string): string {
  return `${context.siteUrl}/products/${toKebab(productName)}`;
}

/*
  Globals for one draft, recolored for its base surface so anything a person
  adds later inherits readable defaults too.
*/
function draftGlobals({
  palette,
  page,
  canvas,
  overrides = {},
}: {
  palette: DemoPalette;
  page: SurfaceInks;
  canvas: string;
  overrides?: Partial<GlobalStyles>;
}): GlobalStyles {
  const button = buttonOn({ fill: palette.primary, background: page.background });
  return {
    ...palette.globals,
    emailBackgroundColor: canvas,
    contentBackgroundColor: page.background,
    baseSpacing: 24,
    buttonBackgroundColor: button.backgroundColor,
    buttonTextColor: button.textColor,
    buttonBorderColor: button.backgroundColor,
    buttonHorizontalPadding: 32,
    buttonVerticalPadding: 15,
    heading1TextColor: page.heading,
    heading2TextColor: page.heading,
    heading3TextColor: page.heading,
    paragraphTextColor: page.body,
    linkTextColor: page.accent,
    dividerColor: mixColors({ from: page.heading, to: page.background, amount: 0.82 }),
    heading1TextAlign: "center",
    heading2TextAlign: "center",
    heading3TextAlign: "left",
    paragraphTextAlign: "left",
    ...overrides,
  };
}

/*
  ---------------------------------------------------------------------------
  Shared pieces
  ---------------------------------------------------------------------------
*/

function addLogo(
  { builder, context }: DraftScope,
  { parentId, width, align, inks }: { parentId: string; width: number; align: "left" | "center"; inks: SurfaceInks },
) {
  if (context.logoSrc !== null) {
    builder.addImage(parentId, {
      src: context.logoSrc,
      alt: `${context.brand.name} logo`,
      width,
      align,
      href: context.siteUrl,
      role: "logo",
      paddingBottom: 0,
    });
    return;
  }
  builder.addText(parentId, {
    text: textDoc(
      paragraph([
        run(context.brand.name, { size: 22, isBold: true, color: inks.heading, font: context.palette.headingFont }),
      ]),
    ),
    textAlign: align,
    textColor: inks.heading,
    paddingBottom: 0,
  });
}

function addImage(
  { builder, context }: DraftScope,
  {
    parentId,
    image,
    ...properties
  }: {
    parentId: string;
    image: DemoBrandImage | undefined;
    width: number;
    href?: string;
    borderRadius?: number;
    paddingBottom?: number;
    backgroundColor?: string;
  },
) {
  if (image === undefined) {
    return;
  }
  builder.addImage(parentId, {
    src: context.resolveAsset(image.src),
    alt: image.alt,
    width: properties.width,
    align: "center",
    ...(properties.href !== undefined ? { href: properties.href } : {}),
    ...(properties.borderRadius !== undefined && properties.borderRadius > 0
      ? { borderRadius: properties.borderRadius }
      : {}),
    ...(properties.backgroundColor !== undefined ? { backgroundColor: properties.backgroundColor } : {}),
    paddingBottom: properties.paddingBottom ?? 0,
  });
}

/*
  A photo cell: a column painted with the photo as a `cover` background over
  a fixed-height spacer, so every cell in a grid crops to the same shape
  (mixed portrait, square and wide source art lines up, and baked-in edge
  bars fall out of frame). Relative URLs fall back to an image block.
*/
function addPhotoColumn(
  { builder, context }: DraftScope,
  {
    rowId,
    image,
    widthPercent,
    height,
    href,
  }: { rowId: string; image: DemoBrandImage | undefined; widthPercent: number; height: number; href: string },
) {
  const src = image === undefined ? null : context.resolveAsset(image.src);
  if (image === undefined || src === null || !isSafeBackgroundImageUrl(src)) {
    const columnId = builder.addColumn(rowId, { widthPercent, verticalAlign: "middle" });
    if (image === undefined) {
      builder.addSpacer(columnId, { height });
      return;
    }
    const width = Math.round((context.contentWidth * widthPercent) / 100);
    addImage({ builder, context }, { parentId: columnId, image, width, href });
    return;
  }
  const columnId = builder.addColumn(rowId, {
    widthPercent,
    verticalAlign: "middle",
    backgroundImageUrl: src,
    backgroundSize: "cover",
    backgroundPosition: "center",
    backgroundRepeat: "no-repeat",
  });
  builder.addSpacer(columnId, { height });
}

/*
  An empty gutter column between photo cells.
*/
function addGutterColumn(builder: DocumentBuilder, { rowId, widthPercent }: { rowId: string; widthPercent: number }) {
  const columnId = builder.addColumn(rowId, { widthPercent });
  builder.addSpacer(columnId, { height: 1 });
}

function socialRuns(context: DraftContext, inks: SurfaceInks) {
  const links = context.brand.kit.socialLinks ?? [];
  return links.slice(0, 4).flatMap((link, index) => [
    ...(index > 0 ? [run(GAP, { size: 12, color: inks.body })] : []),
    run(SOCIAL_PLATFORM_LABELS[link.platform], { size: 12, color: inks.heading, isBold: true, href: link.url }),
  ]);
}

/*
  The required footer. An inverted band swaps the logo for a type wordmark,
  since a dark logo would vanish on it.
*/
function addFooter(scope: DraftScope, { inks, isInverted }: { inks: SurfaceInks; isInverted: boolean }) {
  const { builder, context } = scope;
  const footerCopy = buildFooterCopy(context.copy);
  const sectionId = builder.addSection({
    innerBackgroundColor: inks.background,
    paddingTop: isInverted ? 48 : 8,
    paddingBottom: 44,
    paddingLeft: 40,
    paddingRight: 40,
  });
  const hairline = mixColors({ from: inks.heading, to: inks.background, amount: 0.8 });
  if (isInverted) {
    builder.addText(sectionId, {
      text: textDoc(
        heading({ level: 2 }, [
          run(context.brand.name, { size: 26, color: inks.heading, font: context.palette.headingFont }),
        ]),
        paragraph([run(context.brand.tagline, { size: 13, color: inks.muted })]),
      ),
      textAlign: "center",
      textColor: inks.heading,
      paddingBottom: 24,
    });
  } else {
    builder.addDivider(sectionId, { color: hairline, paddingBottom: 36 });
    addLogo(scope, { parentId: sectionId, width: 96, align: "center", inks });
    builder.addSpacer(sectionId, { height: 20 });
  }
  const social = socialRuns(context, inks);
  if (social.length > 0) {
    builder.addText(sectionId, {
      text: textDoc(paragraph(social)),
      textAlign: "center",
      textColor: inks.heading,
      paddingBottom: 18,
    });
  }
  if (isInverted) {
    builder.addDivider(sectionId, { color: hairline, paddingLeft: 180, paddingRight: 180, paddingBottom: 22 });
  }
  builder.addText(sectionId, {
    text: textDoc(
      paragraph([run(footerCopy.reason, { size: 12, color: inks.muted })]),
      paragraph([run(FOOTER_ORIGIN_LINE, { size: 12, color: inks.muted })]),
      paragraph([
        run(footerCopy.links[0], { size: 12, color: inks.heading, href: `${context.siteUrl}/email/view` }),
        run(DOT_SEPARATOR, { size: 12, color: inks.muted }),
        run(footerCopy.links[1], { size: 12, color: inks.heading, href: `${context.siteUrl}/email/preferences` }),
        run(DOT_SEPARATOR, { size: 12, color: inks.muted }),
        run(footerCopy.unsubscribe, { size: 12, color: inks.heading, href: UNSUBSCRIBE_HREF }),
      ]),
    ),
    textAlign: "center",
    textColor: inks.muted,
    paddingBottom: 0,
  });
}

/*
  ---------------------------------------------------------------------------
  Display type
  ---------------------------------------------------------------------------
*/

/*
  The type scale the drafts share: display headlines at about 3x the 16px
  body with tight leading, and eyebrows as small tracked capitals. Caps come
  from textTransform, so the stored copy keeps its case and stays editable.
*/
const BODY_SIZE = 16;
const EYEBROW_SIZE = 12;
const EYEBROW_TRACKING = 3;
const DISPLAY_LINE_HEIGHT = 1.05;

type Align = "left" | "center";

type TypeSpec = {
  parentId: string;
  text: string;
  color: string;
  align?: Align;
  paddingTop?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  paddingRight?: number;
};

function sidePadding({ paddingTop, paddingLeft, paddingRight }: Pick<TypeSpec, "paddingTop" | "paddingLeft" | "paddingRight">) {
  return {
    ...(paddingTop !== undefined ? { paddingTop } : {}),
    ...(paddingLeft !== undefined ? { paddingLeft } : {}),
    ...(paddingRight !== undefined ? { paddingRight } : {}),
  };
}

function addEyebrow(builder: DocumentBuilder, spec: TypeSpec) {
  builder.addText(spec.parentId, {
    text: textDoc(paragraph([run(spec.text, { size: EYEBROW_SIZE, isBold: true, color: spec.color })])),
    ...(spec.align !== undefined ? { textAlign: spec.align } : {}),
    textColor: spec.color,
    letterSpacing: EYEBROW_TRACKING,
    textTransform: "uppercase",
    paddingBottom: spec.paddingBottom ?? 14,
    ...sidePadding(spec),
  });
}

/*
  `size` is the size a short headline gets; a long one (a scraped product
  name, say) steps down the shared display ladder until it holds three lines
  in `measure`, the width the headline actually sits in.
*/
function addDisplayHeadline(
  builder: DocumentBuilder,
  spec: TypeSpec & { size: number; measure: number; font?: string; isItalic?: boolean },
) {
  const size = fitDisplayHeadlineFontSize({ text: spec.text, maxFontSize: spec.size, measure: spec.measure });
  builder.addText(spec.parentId, {
    text: textDoc(
      heading({ level: 1 }, [
        run(spec.text, {
          size,
          color: spec.color,
          ...(spec.font !== undefined ? { font: spec.font } : {}),
          ...(spec.isItalic === true ? { isItalic: true } : {}),
        }),
      ]),
    ),
    ...(spec.align !== undefined ? { textAlign: spec.align } : {}),
    textColor: spec.color,
    lineHeight: DISPLAY_LINE_HEIGHT,
    letterSpacing: -1,
    paddingBottom: spec.paddingBottom ?? 18,
    ...sidePadding(spec),
  });
}

function addBody(builder: DocumentBuilder, spec: TypeSpec & { size?: number }) {
  builder.addText(spec.parentId, {
    text: textDoc(paragraph([run(spec.text, { size: spec.size ?? BODY_SIZE, color: spec.color })])),
    ...(spec.align !== undefined ? { textAlign: spec.align } : {}),
    textColor: spec.color,
    lineHeight: 1.6,
    paddingBottom: spec.paddingBottom ?? 24,
    ...sidePadding(spec),
  });
}

/*
  A white button for a photo or a dark band, labelled in the brand color
  when it reads, else the brand's deepest ink.
*/
function reversedButton(palette: DemoPalette) {
  const fill = "#ffffff";
  return {
    backgroundColor: fill,
    textColor:
      getContrast({ foreground: palette.primary, background: fill }) >= MIN_BODY_CONTRAST ? palette.primary : palette.deep,
  };
}

/*
  A band color that reads as a deliberate change of surface against the page,
  never a near-identical tint of it: the preferred color when it stands far
  enough off the page, otherwise the brand's deepest color.
*/
const MIN_BAND_CONTRAST = 1.5;

function deliberateBand({ preferred, page, palette }: { preferred: string; page: string; palette: DemoPalette }): string {
  return getContrast({ foreground: preferred, background: page }) >= MIN_BAND_CONTRAST ? preferred : palette.deep;
}

/*
  ---------------------------------------------------------------------------
  Type on a photo
  ---------------------------------------------------------------------------
*/

/*
  The scrim the overlay hero sits under: the brand's deepest color (palette
  guarantees white reads on it at 7:1) at half strength over the photo. Where
  a client drops background images it shows the solid scrim, so the white
  type still reads.
*/
const SCRIM_OPACITY = 0.5;

function addOverlayHero(
  { builder, context }: DraftScope,
  {
    image,
    eyebrow,
    headline,
    body,
    cta,
  }: { image: DemoBrandImage | undefined; eyebrow: string; headline: string; body: string; cta: { label: string; href: string } },
) {
  const { palette } = context;
  const scrim = palette.deep;
  const ink = "#ffffff";
  const muted = mixColors({ from: ink, to: scrim, amount: 0.12 });
  const src = image === undefined ? null : context.resolveAsset(image.src);
  const hasBackgroundPhoto = src !== null && isSafeBackgroundImageUrl(src);
  if (!hasBackgroundPhoto && image !== undefined) {
    /*
      No absolute URL to paint: the photo goes above and the type sits on
      the solid scrim color instead.
    */
    const photoId = builder.addSection({ paddingTop: 0, paddingBottom: 0, paddingLeft: 0, paddingRight: 0 });
    addImage({ builder, context }, { parentId: photoId, image, width: context.contentWidth });
  }
  const sectionId = builder.addSection({
    ...(hasBackgroundPhoto
      ? {
          backgroundImageUrl: src,
          backgroundSize: "cover" as const,
          backgroundPosition: "center" as const,
          backgroundRepeat: "no-repeat" as const,
          backgroundOverlay: { color: scrim, opacity: SCRIM_OPACITY },
        }
      : {}),
    innerBackgroundColor: scrim,
    paddingTop: 128,
    paddingBottom: 120,
    paddingLeft: 0,
    paddingRight: 0,
  });
  addEyebrow(builder, { parentId: sectionId, text: eyebrow, color: ink, align: "center", paddingLeft: 48, paddingRight: 48 });
  addDisplayHeadline(builder, {
    parentId: sectionId,
    text: headline,
    size: 52,
    measure: context.contentWidth - 96,
    color: ink,
    align: "center",
    paddingLeft: 48,
    paddingRight: 48,
  });
  addBody(builder, {
    parentId: sectionId,
    text: body,
    size: 17,
    color: muted,
    align: "center",
    paddingBottom: 32,
    paddingLeft: 72,
    paddingRight: 72,
  });
  builder.addButton(sectionId, {
    label: cta.label,
    href: cta.href,
    align: "center",
    ...reversedButton(palette),
    paddingBottom: 0,
  });
}

/*
  ---------------------------------------------------------------------------
  Draft 1: Hero launch (one white ground, type on the photo)
  ---------------------------------------------------------------------------
*/

function buildHeroLaunch(context: DraftContext, seed: string): DemoDraft {
  const { palette } = context;
  const copy = buildHeroLaunchCopy(context.register, context.copy);
  const page = inksOn({ palette, background: palette.white });
  const builder = createDocumentBuilder({
    seed,
    globals: draftGlobals({
      palette,
      page,
      canvas: mixColors({ from: palette.cream, to: palette.headingInk, amount: 0.05 }),
    }),
  });
  const scope = { builder, context };
  const launchHref = `${context.siteUrl}/new`;

  /*
    Header: logo left, small nav right.
  */
  const headerId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 26,
    paddingBottom: 24,
    paddingLeft: 32,
    paddingRight: 32,
  });
  const headerRow = builder.addRow(headerId);
  const logoColumn = builder.addColumn(headerRow, { widthPercent: 45, verticalAlign: "middle" });
  addLogo(scope, { parentId: logoColumn, width: 112, align: "left", inks: page });
  /*
    One plain nav link: links inside text are always underlined, which made
    the header the only underlined links in the email (owner grading,
    2026-12-09). A link block can drop the underline.
  */
  const navColumn = builder.addColumn(headerRow, { widthPercent: 55, verticalAlign: "middle" });
  const [navLabel] = copy.nav;
  builder.addLink(navColumn, {
    text: navLabel,
    href: `${context.siteUrl}/${toKebab(navLabel)}`,
    textColor: page.heading,
    fontSize: 14,
    isUnderlined: false,
    align: "right",
    paddingBottom: 0,
  });

  /*
    The headline set on the photo itself.
  */
  const [heroImage] = context.pickImages(["hero", "lifestyle"], { count: 1 });
  addOverlayHero(scope, {
    image: heroImage,
    eyebrow: copy.eyebrow,
    headline: copy.headline,
    body: copy.body,
    cta: { label: copy.cta, href: launchHref },
  });

  /*
    2-up product grid on the same white ground: one calm surface, with the
    photography carrying the pace.
  */
  const availableShots = context.pickProductShots({ count: 4 });
  const gridShots = availableShots.slice(0, availableShots.length - (availableShots.length % 2));
  const gridId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 64,
    paddingBottom: 56,
    paddingLeft: 32,
    paddingRight: 32,
  });
  addEyebrow(builder, { parentId: gridId, text: copy.gridEyebrow, color: page.accent, align: "center", paddingBottom: 12 });
  builder.addText(gridId, {
    text: textDoc(heading({ level: 2 }, [run(copy.gridTitle, { size: 36, color: page.heading })])),
    textAlign: "center",
    textColor: page.heading,
    lineHeight: 1.1,
    letterSpacing: -0.5,
    paddingBottom: 12,
  });
  addBody(builder, { parentId: gridId, text: copy.gridIntro, color: page.body, align: "center", paddingBottom: 36 });
  for (let start = 0; start < gridShots.length; start += 2) {
    const pair = gridShots.slice(start, start + 2).map((shot) => ({
      shot,
      name: shot.name,
      href: productHref(context, shot.name),
    }));
    const photoRow = builder.addRow(gridId);
    pair.forEach((item, position) => {
      if (position > 0) {
        addGutterColumn(builder, { rowId: photoRow, widthPercent: 4 });
      }
      addPhotoColumn(scope, {
        rowId: photoRow,
        image: item.shot.image,
        widthPercent: 48,
        height: 300,
        href: item.href,
      });
    });
    /*
      Names and links in rows of their own: a two-line name pushes only its
      own row down, so the links still line up across the pair.
    */
    const nameRow = builder.addRow(gridId);
    pair.forEach((item, position) => {
      if (position > 0) {
        addGutterColumn(builder, { rowId: nameRow, widthPercent: 4 });
      }
      const columnId = builder.addColumn(nameRow, { widthPercent: 48 });
      builder.addText(columnId, {
        text: textDoc(heading({ level: 3 }, [run(item.name, { size: 18, color: page.heading })])),
        textColor: page.heading,
        paddingTop: 16,
        paddingBottom: 6,
      });
    });
    const linkRow = builder.addRow(gridId);
    pair.forEach((item, position) => {
      if (position > 0) {
        addGutterColumn(builder, { rowId: linkRow, widthPercent: 4 });
      }
      const columnId = builder.addColumn(linkRow, { widthPercent: 48 });
      builder.addLink(columnId, {
        text: copy.productLink,
        href: item.href,
        textColor: page.accent,
        fontSize: 14,
        isUnderlined: false,
        paddingBottom: 32,
      });
    });
  }
  /*
    The same action again, once the reader has seen the range.
  */
  builder.addButton(gridId, {
    label: copy.cta,
    href: launchHref,
    align: "center",
    ...buttonOn({ fill: palette.primary, background: page.background }),
    paddingTop: 8,
    paddingBottom: 0,
  });

  /*
    Perks strip under a hairline, labels in tracked caps.
  */
  const perksId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 8,
    paddingBottom: 24,
    paddingLeft: 24,
    paddingRight: 24,
  });
  builder.addDivider(perksId, {
    color: mixColors({ from: page.heading, to: page.background, amount: 0.85 }),
    paddingLeft: 16,
    paddingRight: 16,
    paddingBottom: 32,
  });
  const perksRow = builder.addRow(perksId);
  for (const perk of copy.perks) {
    const columnId = builder.addColumn(perksRow, { widthPercent: 33, paddingLeft: 6, paddingRight: 6 });
    addEyebrow(builder, { parentId: columnId, text: perk.title, color: page.heading, align: "center", paddingBottom: 6 });
    builder.addText(columnId, {
      text: textDoc(paragraph([run(perk.detail, { size: 13, color: page.muted })], "center")),
      textAlign: "center",
      textColor: page.muted,
      paddingBottom: 12,
    });
  }

  addFooter(scope, { inks: page, isInverted: false });
  return { name: "Hero launch", doc: builder.finish() };
}

/*
  ---------------------------------------------------------------------------
  Draft 2: Field journal (cream ground, one deliberate color band)
  ---------------------------------------------------------------------------
*/

/*
  The scene photo with the tallest shape, for a shaped cut. The arch is
  cropped to 4:5 automatically (render/shape-crop in the SDK), so the
  tallest photo is the one that loses the least to that crop.
*/
function pickTallestScene(context: DraftContext): DemoBrandImage | undefined {
  const scenes = context.pickImages(["lifestyle", "hero"], { count: 8 });
  return [...scenes].sort((left, right) => left.width / left.height - right.width / right.height)[0];
}

function buildFieldJournal(context: DraftContext, seed: string): DemoDraft {
  const { palette } = context;
  const copy = buildFieldJournalCopy(context.register, context.copy);
  const page = inksOn({ palette, background: palette.cream, accent: palette.secondary });
  const quoteBand = inksOn({
    palette,
    background: deliberateBand({ preferred: palette.secondary, page: page.background, palette }),
  });
  const builder = createDocumentBuilder({
    seed,
    globals: draftGlobals({
      palette,
      page,
      canvas: mixColors({ from: palette.cream, to: palette.headingInk, amount: 0.08 }),
      overrides: { heading1TextAlign: "left", heading2TextAlign: "left" },
    }),
  });
  const scope = { builder, context };
  const rule = mixColors({ from: page.heading, to: page.background, amount: 0.78 });

  /*
    Masthead: centered logo, then the issue line in tracked caps between two hairlines.
  */
  const mastheadId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 40,
    paddingBottom: 0,
    paddingLeft: 40,
    paddingRight: 40,
  });
  addLogo(scope, { parentId: mastheadId, width: 104, align: "center", inks: page });
  builder.addDivider(mastheadId, { color: rule, paddingTop: 28, paddingBottom: 14 });
  addEyebrow(builder, { parentId: mastheadId, text: copy.issue, color: page.accent, align: "center", paddingBottom: 14 });
  builder.addDivider(mastheadId, { color: rule, paddingBottom: 0 });

  /*
    Title and lede, left aligned at display size.
  */
  const titleId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 56,
    paddingBottom: 8,
    paddingLeft: 48,
    paddingRight: 48,
  });
  addEyebrow(builder, { parentId: titleId, text: copy.kicker, color: page.accent, paddingBottom: 16 });
  addDisplayHeadline(builder, {
    parentId: titleId,
    text: copy.headline,
    size: 48,
    measure: context.contentWidth - 96,
    color: page.heading,
    paddingBottom: 20,
  });
  builder.addText(titleId, {
    text: textDoc(
      paragraph([run(copy.lede, { size: 19, isItalic: true, color: page.muted, font: palette.headingFont })]),
    ),
    textColor: page.muted,
    lineHeight: 1.5,
    paddingBottom: 40,
  });

  /*
    A note from the studio with a shaped photo: a portrait is cut to an arch
    and sits beside the note; a landscape is cut to a pill across the full
    width above it, since a narrow pill would shrink to a sliver.
  */
  const noteImage = pickTallestScene(context);
  const noteId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 0,
    paddingBottom: 48,
    paddingLeft: 40,
    paddingRight: 40,
  });
  const isPortraitNote = noteImage !== undefined && noteImage.width / noteImage.height < 0.95;
  let noteColumn = noteId;
  if (noteImage !== undefined && isPortraitNote) {
    const noteRow = builder.addRow(noteId);
    const imageColumn = builder.addColumn(noteRow, { widthPercent: 44, verticalAlign: "middle" });
    builder.addImage(imageColumn, {
      src: context.resolveAsset(noteImage.src),
      alt: noteImage.alt,
      width: Math.round(((context.contentWidth - 80) * 44) / 100),
      align: "center",
      href: context.siteUrl,
      shape: "arch-top",
      paddingBottom: 0,
    });
    addGutterColumn(builder, { rowId: noteRow, widthPercent: 6 });
    noteColumn = builder.addColumn(noteRow, { widthPercent: 50, verticalAlign: "middle" });
  } else if (noteImage !== undefined) {
    builder.addImage(noteId, {
      src: context.resolveAsset(noteImage.src),
      alt: noteImage.alt,
      width: context.contentWidth - 80,
      align: "center",
      href: context.siteUrl,
      shape: "pill",
      paddingBottom: 32,
    });
  }
  addEyebrow(builder, { parentId: noteColumn, text: copy.noteLabel, color: page.accent, paddingBottom: 12 });
  builder.addText(noteColumn, {
    text: textDoc(
      paragraph([
        run(withPeriod(context.brand.tagline), { size: BODY_SIZE, isBold: true, color: page.heading }),
        run(` ${copy.intro}`, { size: BODY_SIZE, color: page.body }),
      ]),
    ),
    textColor: page.body,
    lineHeight: 1.65,
    paddingBottom: 14,
  });
  builder.addText(noteColumn, {
    text: textDoc(paragraph([run(copy.signOff, { size: 17, isItalic: true, color: page.heading, font: palette.headingFont })])),
    textColor: page.heading,
    paddingBottom: 0,
  });

  /*
    Alternating image/text chapters.
  */
  const chapterShots = context.pickProductShots({ count: 2, skip: 1 });
  const chaptersId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 16,
    paddingBottom: 64,
    paddingLeft: 32,
    paddingRight: 32,
  });
  builder.addDivider(chaptersId, { color: rule, paddingLeft: 16, paddingRight: 16, paddingBottom: 48 });
  copy.chapters.forEach((chapter, index) => {
    const isImageFirst = index % 2 === 0;
    const rowId = builder.addRow(chaptersId);
    const href = productHref(context, chapter.title);
    function addChapterImage() {
      const shot = chapterShots[index];
      if (shot !== undefined) {
        addPhotoColumn(scope, { rowId, image: shot.image, widthPercent: 48, height: 300, href });
      }
    }
    function addChapterText() {
      const columnId = builder.addColumn(rowId, { widthPercent: 46, verticalAlign: "middle" });
      addEyebrow(builder, { parentId: columnId, text: chapter.label, color: page.accent, paddingBottom: 10 });
      builder.addText(columnId, {
        text: textDoc(heading({ level: 2 }, [run(chapter.title, { size: 28, color: page.heading })])),
        textColor: page.heading,
        lineHeight: 1.1,
        letterSpacing: -0.5,
        paddingBottom: 12,
      });
      builder.addText(columnId, {
        text: textDoc(paragraph([run(chapter.body, { size: 15, color: page.body })])),
        textColor: page.body,
        lineHeight: 1.6,
        paddingBottom: 14,
      });
      builder.addLink(columnId, {
        text: chapter.link,
        href,
        textColor: page.heading,
        fontSize: 14,
        isUnderlined: true,
        paddingBottom: 0,
      });
    }
    if (isImageFirst) {
      addChapterImage();
      addGutterColumn(builder, { rowId, widthPercent: 6 });
      addChapterText();
    } else {
      addChapterText();
      addGutterColumn(builder, { rowId, widthPercent: 6 });
      addChapterImage();
    }
    if (index < copy.chapters.length - 1) {
      builder.addSpacer(chaptersId, { height: 48 });
    }
  });

  /*
    The one deliberate band: a pull quote at display size on the secondary color.
  */
  const quoteId = builder.addSection({
    innerBackgroundColor: quoteBand.background,
    paddingTop: 72,
    paddingBottom: 68,
    paddingLeft: 56,
    paddingRight: 56,
  });
  builder.addText(quoteId, {
    text: textDoc(
      heading({ level: 2, align: "center" }, [
        run(`“${copy.quote}”`, { size: 36, isItalic: true, color: quoteBand.heading, font: palette.headingFont }),
      ]),
    ),
    textAlign: "center",
    textColor: quoteBand.heading,
    lineHeight: 1.15,
    letterSpacing: -0.5,
    paddingBottom: 24,
  });
  addEyebrow(builder, { parentId: quoteId, text: copy.quoteAttribution, color: quoteBand.muted, align: "center", paddingBottom: 0 });

  /*
    Closing call to action, outlined button.
  */
  const closingId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 64,
    paddingBottom: 56,
    paddingLeft: 56,
    paddingRight: 56,
  });
  builder.addText(closingId, {
    text: textDoc(heading({ level: 2, align: "center" }, [run(copy.closingTitle, { size: 34, color: page.heading })])),
    textAlign: "center",
    textColor: page.heading,
    lineHeight: 1.1,
    letterSpacing: -0.5,
    paddingBottom: 12,
  });
  addBody(builder, { parentId: closingId, text: copy.closingBody, color: page.body, align: "center", paddingBottom: 28 });
  builder.addButton(closingId, {
    label: copy.cta,
    href: `${context.siteUrl}/journal`,
    align: "center",
    backgroundColor: page.background,
    textColor: page.heading,
    borderSize: 1,
    borderColor: page.heading,
    borderStyle: "solid",
    paddingBottom: 0,
  });

  addFooter(scope, { inks: page, isInverted: false });
  return { name: "Field journal", doc: builder.finish() };
}

/*
  ---------------------------------------------------------------------------
  Draft 3: Season sale (bold color bands, headline first)
  ---------------------------------------------------------------------------
*/

function buildSeasonSale(context: DraftContext, seed: string): DemoDraft {
  const { palette } = context;
  const copy = buildSeasonSaleCopy(context.register, context.copy);
  const page = inksOn({ palette, background: palette.white });
  const strip = inksOn({
    palette,
    background: deliberateBand({ preferred: palette.secondary, page: palette.white, palette }),
  });
  const banner = inksOn({
    palette,
    background: deliberateBand({ preferred: palette.primary, page: palette.white, palette }),
  });
  const footer = inksOn({ palette, background: palette.deep });
  const builder = createDocumentBuilder({
    seed,
    globals: draftGlobals({ palette, page, canvas: palette.cream }),
  });
  const scope = { builder, context };
  const saleHref = `${context.siteUrl}/sale`;

  /*
    Announcement strip in tracked caps.
  */
  const stripId = builder.addSection({
    innerBackgroundColor: strip.background,
    paddingTop: 12,
    paddingBottom: 12,
    paddingLeft: 24,
    paddingRight: 24,
  });
  addEyebrow(builder, { parentId: stripId, text: copy.strip, color: strip.heading, align: "center", paddingBottom: 0 });

  /*
    Centered logo.
  */
  const headerId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 28,
    paddingBottom: 8,
    paddingLeft: 32,
    paddingRight: 32,
  });
  addLogo(scope, { parentId: headerId, width: 120, align: "center", inks: page });

  /*
    Headline first, oversized, then the photo answers it.
  */
  const leadId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 40,
    paddingBottom: 56,
    paddingLeft: 32,
    paddingRight: 32,
  });
  addEyebrow(builder, { parentId: leadId, text: copy.eyebrow, color: page.accent, align: "center", paddingBottom: 14 });
  addDisplayHeadline(builder, {
    parentId: leadId,
    text: copy.headline,
    size: 64,
    measure: context.contentWidth - 64,
    color: page.heading,
    align: "center",
    paddingBottom: 32,
  });
  const [saleImage] = context.pickImages(["lifestyle", "hero"], { count: 1, skip: 1 });
  const leadPhotoRow = builder.addRow(leadId);
  addPhotoColumn(scope, { rowId: leadPhotoRow, image: saleImage, widthPercent: 100, height: 340, href: saleHref });
  addBody(builder, {
    parentId: leadId,
    text: copy.subhead,
    size: 17,
    color: page.body,
    align: "center",
    paddingTop: 28,
    paddingBottom: 24,
    paddingLeft: 32,
    paddingRight: 32,
  });
  builder.addButton(leadId, {
    label: copy.cta,
    href: saleHref,
    align: "center",
    ...buttonOn({ fill: palette.primary, background: page.background }),
    horizontalPadding: 40,
    verticalPadding: 17,
    paddingTop: 0,
    paddingBottom: 0,
  });

  /*
    3-up product cards on a solid band of the brand color.
  */
  const availableCardShots = context.pickProductShots({ count: 6 });
  const cardShots = availableCardShots.length >= 6 ? availableCardShots : availableCardShots.slice(0, 3);
  const cardsPerRow = Math.min(3, cardShots.length);
  const gridId = builder.addSection({
    innerBackgroundColor: banner.background,
    paddingTop: 56,
    paddingBottom: 32,
    paddingLeft: 24,
    paddingRight: 24,
  });
  builder.addText(gridId, {
    text: textDoc(heading({ level: 2 }, [run(copy.gridTitle, { size: 36, color: banner.heading })])),
    textAlign: "center",
    textColor: banner.heading,
    lineHeight: 1.1,
    letterSpacing: -0.5,
    paddingBottom: 32,
  });
  const cardWidths = cardsPerRow === 3 ? [31, 3.5, 31, 3.5, 31] : cardsPerRow === 2 ? [48, 4, 48] : [100];
  for (let start = 0; start < cardShots.length; start += cardsPerRow) {
    const trio = cardShots.slice(start, start + cardsPerRow).map((shot, offset) => ({
      index: start + offset,
      shot,
      name: shot.name,
      href: productHref(context, shot.name),
    }));
    type CardCell = { item: (typeof trio)[number]; rowId: string; widthPercent: number };
    function addCardRow(addCell: (cell: CardCell) => void) {
      const rowId = builder.addRow(gridId);
      trio.forEach((item, position) => {
        if (position > 0) {
          addGutterColumn(builder, { rowId, widthPercent: cardWidths[position * 2 - 1] });
        }
        addCell({ item, rowId, widthPercent: cardWidths[position * 2] });
      });
    }
    addCardRow(({ item, rowId, widthPercent }) =>
      addPhotoColumn(scope, { rowId, image: item.shot.image, widthPercent, height: 200, href: item.href }),
    );
    addCardRow(({ item, rowId, widthPercent }) => {
      const columnId = builder.addColumn(rowId, { widthPercent });
      addEyebrow(builder, {
        parentId: columnId,
        text: copy.cardBadges[item.index],
        color: banner.heading,
        paddingTop: 16,
        paddingBottom: 6,
      });
      builder.addText(columnId, {
        text: textDoc(heading({ level: 3 }, [run(item.name, { size: 16, color: banner.heading })])),
        textColor: banner.heading,
        paddingTop: 0,
        paddingBottom: 8,
      });
      builder.addLink(columnId, {
        text: copy.cardLink,
        href: item.href,
        textColor: banner.heading,
        fontSize: 13,
        isUnderlined: true,
        paddingBottom: 0,
      });
    });
    builder.addSpacer(gridId, { height: 28 });
  }

  /*
    The code, back on white, at numeral size, and the same action once more.
  */
  const codeId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 56,
    paddingBottom: 60,
    paddingLeft: 40,
    paddingRight: 40,
  });
  addEyebrow(builder, { parentId: codeId, text: copy.codeIntro, color: page.heading, align: "center", paddingBottom: 10 });
  builder.addText(codeId, {
    text: textDoc(heading({ level: 2, align: "center" }, [run(copy.code, { size: 48, color: page.accent })])),
    textAlign: "center",
    textColor: page.accent,
    lineHeight: 1.05,
    letterSpacing: 4,
    paddingBottom: 10,
  });
  builder.addText(codeId, {
    text: textDoc(paragraph([run(copy.codeFinePrint, { size: 13, color: page.muted })], "center")),
    textAlign: "center",
    textColor: page.muted,
    paddingBottom: 28,
  });
  builder.addButton(codeId, {
    label: copy.cta,
    href: saleHref,
    align: "center",
    ...buttonOn({ fill: palette.primary, background: page.background }),
    horizontalPadding: 40,
    verticalPadding: 17,
    paddingBottom: 0,
  });

  addFooter(scope, { inks: footer, isInverted: true });
  return { name: "Season sale", doc: builder.finish() };
}

/*
  ---------------------------------------------------------------------------
  Entry point
  ---------------------------------------------------------------------------
*/

const DRAFT_BUILDERS = [buildHeroLaunch, buildFieldJournal, buildSeasonSale] as const;

export function buildDemoDrafts(brand: DemoBrandInput, options: DemoDraftOptions = {}): DemoDraft[] {
  const context = buildContext(brand, options);
  return DRAFT_BUILDERS.map((buildDraft, index) => buildDraft(context, `${brand.slug}:${index}`));
}
