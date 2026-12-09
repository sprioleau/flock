import { isSafeBackgroundImageUrl, type GlobalStyles } from "@flock/email-sdk";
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
  pickReadable,
  type DemoPalette,
  type SurfaceInks,
} from "./palette";
import type { DemoBrandImage, DemoBrandImageRole, DemoBrandInput, DemoDraft, DemoDraftOptions } from "./types";

/*
  Turns a demo brand into three visually distinct, finished-looking campaign
  drafts for the landing canvas. Layout AND color treatment differ per draft:

    1. "Hero launch"   LIGHT. White page, brand color as the accent only.
                       Full-bleed hero photo, big centered headline + CTA,
                       2-up product grid on a cream band, perks strip.
    2. "Field journal" TINTED. Cream page, the brand's SECONDARY color for
                       labels and a solid pull-quote band. Editorial masthead,
                       inset feature photo, alternating image/text chapters,
                       outlined CTA.
    3. "Season sale"   BOLD. Secondary-color announcement strip, a solid
                       primary-color banner with oversized type, full-bleed
                       photo, 3-up product cards, promo-code box, and a footer
                       inverted onto the brand's deepest color.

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
  A photograph spanning the full content width, edge to edge. With an
  absolute URL it is painted as a `cover` background on a fixed-height band,
  slightly taller than the photo's own aspect, so the sides are cropped a
  touch: scraped campaign art often carries thin white bars baked into its
  edges, and this keeps them out of frame. A relative URL (no asset origin)
  falls back to a plain full-width image block.
*/
function addFullBleedPhoto(
  { builder, context }: DraftScope,
  { image, href, maxHeight }: { image: DemoBrandImage | undefined; href: string; maxHeight: number },
) {
  if (image === undefined) {
    return;
  }
  const src = context.resolveAsset(image.src);
  const width = context.contentWidth;
  if (isSafeBackgroundImageUrl(src)) {
    const aspect = image.width / Math.max(1, image.height);
    const height = Math.round(Math.min(maxHeight, Math.max(260, width / (aspect * 0.88))));
    const sectionId = builder.addSection({
      backgroundImageUrl: src,
      backgroundSize: "cover",
      backgroundPosition: "center",
      backgroundRepeat: "no-repeat",
      innerBackgroundColor: context.palette.deep,
      paddingTop: 0,
      paddingBottom: 0,
      paddingLeft: 0,
      paddingRight: 0,
    });
    builder.addSpacer(sectionId, { height });
    return;
  }
  const sectionId = builder.addSection({ paddingTop: 0, paddingBottom: 0, paddingLeft: 0, paddingRight: 0 });
  addImage({ builder, context }, { parentId: sectionId, image, width, href });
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
  Draft 1: Hero launch (light)
  ---------------------------------------------------------------------------
*/

function buildHeroLaunch(context: DraftContext, seed: string): DemoDraft {
  const { palette } = context;
  const copy = buildHeroLaunchCopy(context.register, context.copy);
  const page = inksOn({ palette, background: palette.white });
  const band = inksOn({ palette, background: palette.cream });
  const builder = createDocumentBuilder({
    seed,
    globals: draftGlobals({
      palette,
      page,
      canvas: mixColors({ from: palette.cream, to: palette.headingInk, amount: 0.05 }),
    }),
  });
  const scope = { builder, context };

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

  const [heroImage] = context.pickImages(["hero", "lifestyle"], { count: 1 });
  addFullBleedPhoto(scope, { image: heroImage, href: context.siteUrl, maxHeight: 400 });

  /*
    Headline block.
  */
  const leadId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 52,
    paddingBottom: 56,
    paddingLeft: 56,
    paddingRight: 56,
  });
  builder.addText(leadId, {
    text: textDoc(paragraph([run(copy.eyebrow.toUpperCase(), { size: 12, isBold: true, color: page.accent })])),
    textAlign: "center",
    textColor: page.accent,
    paddingBottom: 14,
  });
  builder.addText(leadId, {
    text: textDoc(heading({ level: 1 }, [run(copy.headline, { size: 40, color: page.heading })])),
    textAlign: "center",
    textColor: page.heading,
    paddingBottom: 18,
  });
  builder.addText(leadId, {
    text: textDoc(paragraph([run(copy.body, { size: 16, color: page.body })])),
    textAlign: "center",
    textColor: page.body,
    paddingBottom: 32,
  });
  builder.addButton(leadId, {
    label: copy.cta,
    href: `${context.siteUrl}/new`,
    align: "center",
    ...buttonOn({ fill: palette.primary, background: page.background }),
    paddingBottom: 0,
  });

  /*
    2-up product grid on the cream band.
  */
  const availableShots = context.pickProductShots({ count: 4 });
  const gridShots = availableShots.slice(0, availableShots.length - (availableShots.length % 2));
  const gridId = builder.addSection({
    innerBackgroundColor: band.background,
    paddingTop: 52,
    paddingBottom: 28,
    paddingLeft: 32,
    paddingRight: 32,
  });
  builder.addText(gridId, {
    text: textDoc(
      heading({ level: 2 }, [run(copy.gridTitle, { size: 28, color: band.heading })]),
      paragraph([run(copy.gridIntro, { size: 15, color: band.body })], "center"),
    ),
    textAlign: "center",
    textColor: band.heading,
    paddingBottom: 32,
  });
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
        height: 252,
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
        text: textDoc(heading({ level: 3 }, [run(item.name, { size: 18, color: band.heading })])),
        textColor: band.heading,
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
        textColor: band.accent,
        fontSize: 14,
        isUnderlined: false,
        paddingBottom: 28,
      });
    });
  }

  /*
    Perks strip.
  */
  const perksId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 36,
    paddingBottom: 12,
    paddingLeft: 24,
    paddingRight: 24,
  });
  const perksRow = builder.addRow(perksId);
  for (const perk of copy.perks) {
    const columnId = builder.addColumn(perksRow, { widthPercent: 33, paddingLeft: 6, paddingRight: 6 });
    builder.addText(columnId, {
      text: textDoc(
        paragraph([run(perk.title, { size: 14, isBold: true, color: page.heading })], "center"),
        paragraph([run(perk.detail, { size: 13, color: page.muted })], "center"),
      ),
      textAlign: "center",
      textColor: page.body,
      paddingBottom: 12,
    });
  }

  addFooter(scope, { inks: page, isInverted: false });
  return { name: "Hero launch", doc: builder.finish() };
}

/*
  ---------------------------------------------------------------------------
  Draft 2: Field journal (tinted, secondary color)
  ---------------------------------------------------------------------------
*/

function buildFieldJournal(context: DraftContext, seed: string): DemoDraft {
  const { palette } = context;
  const copy = buildFieldJournalCopy(context.register, context.copy);
  const page = inksOn({ palette, background: palette.cream, accent: palette.secondary });
  const quoteBand = inksOn({ palette, background: palette.secondary });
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
    Masthead: centered logo between two hairlines.
  */
  const mastheadId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 40,
    paddingBottom: 0,
    paddingLeft: 40,
    paddingRight: 40,
  });
  addLogo(scope, { parentId: mastheadId, width: 104, align: "center", inks: page });
  builder.addDivider(mastheadId, { color: rule, paddingTop: 28, paddingBottom: 12 });
  builder.addText(mastheadId, {
    text: textDoc(paragraph([run(copy.issue.toUpperCase(), { size: 11, isBold: true, color: page.accent })])),
    textAlign: "center",
    textColor: page.accent,
    paddingBottom: 12,
  });
  builder.addDivider(mastheadId, { color: rule, paddingBottom: 0 });

  /*
    Title and lede.
  */
  const titleId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 44,
    paddingBottom: 0,
    paddingLeft: 48,
    paddingRight: 48,
  });
  builder.addText(titleId, {
    text: textDoc(heading({ level: 1 }, [run(copy.headline, { size: 42, color: page.heading })])),
    textColor: page.heading,
    paddingBottom: 16,
  });
  builder.addText(titleId, {
    text: textDoc(
      paragraph([run(copy.lede, { size: 18, isItalic: true, color: page.muted, font: palette.headingFont })]),
    ),
    textColor: page.muted,
    paddingBottom: 32,
  });

  /*
    Inset feature photograph.
  */
  const [featureImage] = context.pickImages(["lifestyle", "hero"], { count: 1 });
  const featureId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 0,
    paddingBottom: 0,
    paddingLeft: 32,
    paddingRight: 32,
  });
  const featureRow = builder.addRow(featureId);
  addPhotoColumn(scope, {
    rowId: featureRow,
    image: featureImage,
    widthPercent: 100,
    height: 340,
    href: context.siteUrl,
  });

  /*
    Intro paragraph.
  */
  const introId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 36,
    paddingBottom: 12,
    paddingLeft: 48,
    paddingRight: 48,
  });
  builder.addText(introId, {
    text: textDoc(
      paragraph([
        run(withPeriod(context.brand.tagline), { size: 16, isBold: true, color: page.heading }),
        run(` ${copy.intro}`, { size: 16, color: page.body }),
      ]),
    ),
    textColor: page.body,
    paddingBottom: 24,
  });

  /*
    Alternating image/text chapters.
  */
  const chapterShots = context.pickProductShots({ count: 2, skip: 1 });
  const chaptersId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 16,
    paddingBottom: 48,
    paddingLeft: 32,
    paddingRight: 32,
  });
  copy.chapters.forEach((chapter, index) => {
    const isImageFirst = index % 2 === 0;
    const rowId = builder.addRow(chaptersId);
    const href = productHref(context, chapter.title);
    function addChapterImage() {
      const shot = chapterShots[index];
      if (shot !== undefined) {
        addPhotoColumn(scope, { rowId, image: shot.image, widthPercent: 48, height: 280, href });
      }
    }
    function addChapterText() {
      const columnId = builder.addColumn(rowId, { widthPercent: 46, verticalAlign: "middle" });
      builder.addText(columnId, {
        text: textDoc(paragraph([run(chapter.label.toUpperCase(), { size: 11, isBold: true, color: page.accent })])),
        textColor: page.accent,
        paddingBottom: 8,
      });
      builder.addText(columnId, {
        text: textDoc(heading({ level: 2 }, [run(chapter.title, { size: 24, color: page.heading })])),
        textColor: page.heading,
        paddingBottom: 10,
      });
      builder.addText(columnId, {
        text: textDoc(paragraph([run(chapter.body, { size: 15, color: page.body })])),
        textColor: page.body,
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
      builder.addSpacer(chaptersId, { height: 40 });
    }
  });

  /*
    Pull quote on a solid band of the secondary color.
  */
  const quoteId = builder.addSection({
    innerBackgroundColor: quoteBand.background,
    paddingTop: 56,
    paddingBottom: 52,
    paddingLeft: 64,
    paddingRight: 64,
  });
  builder.addDivider(quoteId, {
    color: quoteBand.heading,
    thickness: 2,
    paddingLeft: 212,
    paddingRight: 212,
    paddingBottom: 28,
  });
  builder.addText(quoteId, {
    text: textDoc(
      heading({ level: 2, align: "center" }, [
        run(`“${copy.quote}”`, { size: 28, isItalic: true, color: quoteBand.heading, font: palette.headingFont }),
      ]),
    ),
    textAlign: "center",
    textColor: quoteBand.heading,
    paddingBottom: 18,
  });
  builder.addText(quoteId, {
    text: textDoc(
      paragraph([
        run(`— ${copy.quoteAttribution}`.toUpperCase(), { size: 11, isBold: true, color: quoteBand.muted }),
      ]),
    ),
    textAlign: "center",
    textColor: quoteBand.muted,
    paddingBottom: 0,
  });

  /*
    Closing call to action, outlined button.
  */
  const closingId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 52,
    paddingBottom: 52,
    paddingLeft: 56,
    paddingRight: 56,
  });
  builder.addText(closingId, {
    text: textDoc(
      heading({ level: 2, align: "center" }, [run(copy.closingTitle, { size: 26, color: page.heading })]),
      paragraph([run(copy.closingBody, { size: 15, color: page.body })], "center"),
    ),
    textAlign: "center",
    textColor: page.body,
    paddingBottom: 26,
  });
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
  Draft 3: Season sale (bold)
  ---------------------------------------------------------------------------
*/

function buildSeasonSale(context: DraftContext, seed: string): DemoDraft {
  const { palette } = context;
  const copy = buildSeasonSaleCopy(context.register, context.copy);
  const page = inksOn({ palette, background: palette.white });
  const strip = inksOn({ palette, background: palette.secondary });
  const banner = inksOn({ palette, background: palette.primary });
  const band = inksOn({ palette, background: palette.cream });
  const footer = inksOn({ palette, background: palette.deep });
  const builder = createDocumentBuilder({
    seed,
    globals: draftGlobals({ palette, page, canvas: palette.cream }),
  });
  const scope = { builder, context };

  /*
    Announcement strip in the secondary color.
  */
  const stripId = builder.addSection({
    innerBackgroundColor: strip.background,
    paddingTop: 12,
    paddingBottom: 12,
    paddingLeft: 24,
    paddingRight: 24,
  });
  builder.addText(stripId, {
    text: textDoc(paragraph([run(copy.strip.toUpperCase(), { size: 11, isBold: true, color: strip.heading })])),
    textAlign: "center",
    textColor: strip.heading,
    paddingBottom: 0,
  });

  /*
    Centered logo.
  */
  const headerId = builder.addSection({
    innerBackgroundColor: page.background,
    paddingTop: 28,
    paddingBottom: 28,
    paddingLeft: 32,
    paddingRight: 32,
  });
  addLogo(scope, { parentId: headerId, width: 120, align: "center", inks: page });

  /*
    Solid primary banner with oversized type and a reversed button.
  */
  const bannerId = builder.addSection({
    innerBackgroundColor: banner.background,
    paddingTop: 60,
    paddingBottom: 60,
    paddingLeft: 40,
    paddingRight: 40,
  });
  builder.addText(bannerId, {
    text: textDoc(paragraph([run(copy.eyebrow.toUpperCase(), { size: 13, isBold: true, color: banner.heading })])),
    textAlign: "center",
    textColor: banner.heading,
    paddingBottom: 10,
  });
  builder.addText(bannerId, {
    text: textDoc(heading({ level: 1 }, [run(copy.headline, { size: 58, color: banner.heading })])),
    textAlign: "center",
    textColor: banner.heading,
    paddingBottom: 16,
  });
  builder.addText(bannerId, {
    text: textDoc(paragraph([run(copy.subhead, { size: 17, color: banner.body })])),
    textAlign: "center",
    textColor: banner.body,
    paddingLeft: 24,
    paddingRight: 24,
    paddingBottom: 32,
  });
  const reversedFill = banner.heading;
  builder.addButton(bannerId, {
    label: copy.cta,
    href: `${context.siteUrl}/sale`,
    align: "center",
    backgroundColor: reversedFill,
    textColor:
      getContrast({ foreground: palette.primary, background: reversedFill }) >= MIN_BODY_CONTRAST
        ? palette.primary
        : pickReadable({ background: reversedFill, candidates: ["#ffffff", "#111111"] }),
    horizontalPadding: 40,
    verticalPadding: 17,
    paddingBottom: 0,
  });

  const [saleImage] = context.pickImages(["lifestyle", "hero"], { count: 1, skip: 1 });
  addFullBleedPhoto(scope, { image: saleImage, href: `${context.siteUrl}/sale`, maxHeight: 440 });

  /*
    3-up product cards: white cards on the cream band.
  */
  const availableCardShots = context.pickProductShots({ count: 6 });
  const cardShots = availableCardShots.length >= 6 ? availableCardShots : availableCardShots.slice(0, 3);
  const cardsPerRow = Math.min(3, cardShots.length);
  const gridId = builder.addSection({
    innerBackgroundColor: band.background,
    paddingTop: 52,
    paddingBottom: 12,
    paddingLeft: 18,
    paddingRight: 18,
  });
  builder.addText(gridId, {
    text: textDoc(heading({ level: 2 }, [run(copy.gridTitle, { size: 28, color: band.heading })])),
    textAlign: "center",
    textColor: band.heading,
    paddingBottom: 28,
  });
  const cardWidths = cardsPerRow === 3 ? [33, 34, 33] : cardsPerRow === 2 ? [50, 50] : [100];
  for (let start = 0; start < cardShots.length; start += cardsPerRow) {
    const trio = cardShots.slice(start, start + cardsPerRow).map((shot, offset) => {
      const index = start + offset;
      return { index, shot, name: shot.name, href: productHref(context, shot.name), widthPercent: cardWidths[offset] };
    });
    /*
      A seamless photo strip over a white caption panel: every photo crops to
      the same height whatever its source shape.
    */
    const photoRow = builder.addRow(gridId);
    for (const item of trio) {
      addPhotoColumn(scope, {
        rowId: photoRow,
        image: item.shot.image,
        widthPercent: item.widthPercent,
        height: 188,
        href: item.href,
      });
    }
    const captionRow = builder.addRow(gridId, { backgroundColor: page.background });
    for (const item of trio) {
      const columnId = builder.addColumn(captionRow, {
        widthPercent: item.widthPercent,
        backgroundColor: page.background,
      });
      builder.addText(columnId, {
        text: textDoc(
          paragraph([
            run(copy.cardBadges[item.index].toUpperCase(), { size: 11, isBold: true, color: page.accent }),
          ]),
          heading({ level: 3 }, [run(item.name, { size: 16, color: page.heading })]),
          paragraph([run(copy.cardLink, { size: 13, isBold: true, color: page.heading, href: item.href })]),
        ),
        textColor: page.body,
        paddingTop: 18,
        paddingBottom: 20,
        paddingLeft: 16,
        paddingRight: 12,
      });
    }
    builder.addSpacer(gridId, { height: 18 });
  }

  /*
    Promo code box.
  */
  const codeId = builder.addSection({
    innerBackgroundColor: band.background,
    paddingTop: 18,
    paddingBottom: 52,
    paddingLeft: 25,
    paddingRight: 25,
  });
  builder.addText(codeId, {
    text: textDoc(
      paragraph([run(copy.codeIntro, { size: 14, color: page.body })], "center"),
      heading({ level: 2, align: "center" }, [run(copy.code, { size: 34, color: page.accent })]),
      paragraph([run(copy.codeFinePrint, { size: 12, color: page.muted })], "center"),
    ),
    textAlign: "center",
    textColor: page.body,
    backgroundColor: page.background,
    paddingTop: 28,
    paddingBottom: 26,
    paddingLeft: 24,
    paddingRight: 24,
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
