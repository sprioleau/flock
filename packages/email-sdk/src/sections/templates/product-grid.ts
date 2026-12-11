import { z } from "zod";
import {
  createSectionComposer,
  headingNode,
  imageSrcParamSchema,
  paragraphNode,
  resolveImageSrc,
  textDocOf,
  textRun,
  type LeafSpec,
} from "../build-helpers";
import { defineSectionTemplate } from "../types";

/*
  `product-grid` — a shoppable grid of 2 to 6 products, two or three to a
  row: a square photo, the name, the price and a "Shop now" link for each.
  `product` features ONE item beside its copy; this is the catalog's answer
  to "our favourites", "new arrivals" and gift guides, which a sale email
  reaches for far more often.

  Short copy per tile (a name and a price) stays side by side on phones,
  which is how shoppable grids read in the inbox: the renderer stacks a row
  only when a column carries running copy (render/mobile.ts).
*/

const modelFacingGridProductSchema = z
  .strictObject({
    name: z.string().min(1).describe("The product's name, short (two to five words)."),
    price: z
      .string()
      .min(1)
      .describe('The price as display text, currency included ("$48", "€39.90", "From $20").'),
    imageAlt: z.string().min(1).describe("Alt text describing the product photo (required for accessibility)."),
    href: z
      .string()
      .min(1)
      .optional()
      .describe(
        "The product page: an absolute URL. The photo and the buy button link here. Omit and the tile has no button and its photo links nowhere.",
      ),
  })
  .describe("One product tile: name, display price, photo alt text and its product page.");

const gridProductSchema = modelFacingGridProductSchema.extend({
  imageSrc: imageSrcParamSchema,
});

const DEFAULT_GRID_PRODUCTS = [
  { name: "The Everyday Tote", price: "$48", imageAlt: "Canvas tote bag", href: "https://example.com/shop" },
  { name: "Weekend Duffel", price: "$96", imageAlt: "Leather duffel bag", href: "https://example.com/shop" },
  { name: "Card Wallet", price: "$32", imageAlt: "Slim card wallet", href: "https://example.com/shop" },
  { name: "Travel Pouch", price: "$24", imageAlt: "Zip travel pouch", href: "https://example.com/shop" },
];

const PRODUCTS_DESCRIPTION =
  "2–6 products, left to right, top to bottom. Only real products with their real prices.";

const COLUMNS_DESCRIPTION =
  "Products per row: 2 (larger tiles, the default) or 3 (a denser edit). Omit to let the count decide: three products sit in one row of three, any other count two to a row.";

const commonParams = {
  heading: z
    .string()
    .min(1)
    .optional()
    .describe('Optional short heading above the grid (like "New arrivals"). Omit for the grid alone.'),
  columns: z.union([z.literal(2), z.literal(3)]).optional().describe(COLUMNS_DESCRIPTION),
  buttonLabel: z
    .string()
    .min(1)
    .optional()
    .describe(
      'The buy link\'s label under every tile that has a product page (like "Shop now"). Omit for tiles with no link.',
    ),
};

const PRODUCT_GRID_PARAMS_DESCRIPTION =
  "Product-grid content: an optional heading, 2–6 products and an optional buy-button label.";

export const productGridParamsSchema = z
  .strictObject({
    ...commonParams,
    products: z
      .array(gridProductSchema)
      .min(2)
      .max(6)
      .default(DEFAULT_GRID_PRODUCTS)
      .describe(PRODUCTS_DESCRIPTION),
  })
  .describe(PRODUCT_GRID_PARAMS_DESCRIPTION);

/*
  A product is a LIST item, so its image-source override is dropped by
  declaring the item in both widths (as image-gallery does).
*/
const productGridModelFacingParamsSchema = z
  .strictObject({
    ...commonParams,
    products: z
      .array(modelFacingGridProductSchema)
      .min(2)
      .max(6)
      .default(DEFAULT_GRID_PRODUCTS)
      .describe(PRODUCTS_DESCRIPTION),
  })
  .describe(PRODUCT_GRID_PARAMS_DESCRIPTION);

/*
  Tiles per row: the caller's choice, else 3 for exactly three products (one
  full row) and 2 for every other count. Two to a row is the default because
  a grid stays side by side on phones, where a third of the width leaves a
  tile about 100px wide.
*/
export function resolveProductGridColumns(productCount: number, columns?: 2 | 3): 2 | 3 {
  if (columns !== undefined) {
    return columns;
  }
  return productCount === 3 ? 3 : 2;
}

/*
  Split the products into rows of `columns`. A short last row (5 products
  three to a row) splits its width between fewer tiles, so its photos are
  capped at a full row's tile width (see GRID_TILE_IMAGE_WIDTH) and every
  photo in the grid reads the same size.
*/
export function chunkProductGrid<T>(products: readonly T[], columns: 2 | 3): T[][] {
  const rows: T[][] = [];
  for (let start = 0; start < products.length; start += columns) {
    rows.push(products.slice(start, start + columns));
  }
  return rows;
}

/*
  A tile photo's width in a full row at the 600px email-safe content width,
  after section padding and gutters: about 260px two to a row and 170px
  three to a row. Only a short last row sets it; a full row's photos fill
  their columns.
*/
export const GRID_TILE_IMAGE_WIDTH: Readonly<Record<2 | 3, number>> = { 2: 260, 3: 170 };

export const productGridTemplate = defineSectionTemplate({
  id: "product-grid",
  name: "Product grid",
  category: "content",
  useWhen:
    "Show 2–6 products for sale in a shoppable grid, each a square photo, its name, its price and a buy link, for new arrivals, best sellers, gift guides or a curated edit.",
  paramsSchema: productGridParamsSchema,
  /*
    Every tile's name and price is a claim about a real thing for sale, the
    same harm as an invented quote. A grid needs at least two of them.
  */
  contentRequirements: {
    copyParams: [],
    listParams: [{ param: "products", minimumCount: 2 }],
    imageCount: 2,
  },
  /*
    The sample tiles link to example.com, so the gallery shows the buttons.
    A real draft supplies its own products (see contentRequirements), so a
    sample link never reaches one.
  */
  previewParams: { heading: "Our favourites", buttonLabel: "Shop now" },
  modelFacingParamsSchema: productGridModelFacingParamsSchema,
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    if (params.heading !== undefined) {
      composer.addLeaf({
        kind: "text",
        text: textDocOf([headingNode({ level: 2, content: params.heading })]),
        textAlign: "center",
      });
    }
    const columns = resolveProductGridColumns(params.products.length, params.columns);
    for (const row of chunkProductGrid(params.products, columns)) {
      const isShortRow = row.length < columns;
      const tiles = row.map((product) => {
        const leaves: LeafSpec[] = [
          {
            kind: "image",
            src: resolveImageSrc({ src: product.imageSrc, width: 600, height: 600 }),
            alt: product.imageAlt,
            /*
              One square crop for every tile, so photos shot at different
              proportions still make an even grid.
            */
            aspect: "1:1",
            ...(isShortRow ? { width: GRID_TILE_IMAGE_WIDTH[columns], align: "center" as const } : {}),
            ...(product.href !== undefined ? { href: product.href } : {}),
          },
          {
            kind: "text",
            text: textDocOf([
              paragraphNode([textRun(product.name, [{ type: "bold" }])]),
              paragraphNode(product.price),
            ]),
            textAlign: "center",
          },
        ];
        /*
          A text link, not a button: a grid of six full buttons competes
          with the email's one main action, and a button label wraps in a
          phone-width tile. The photo links to the same page.
        */
        if (params.buttonLabel !== undefined && product.href !== undefined) {
          leaves.push({ kind: "link", text: params.buttonLabel, href: product.href, align: "center" });
        }
        return { verticalAlign: "top" as const, leaves };
      });
      /*
        A row is 2–4 columns: one product left over goes directly in the
        section, centred at a tile's width.
      */
      if (tiles.length === 1) {
        for (const leaf of tiles[0]!.leaves) {
          composer.addLeaf(leaf);
        }
        continue;
      }
      composer.addColumns(tiles);
    }
    return composer.finish();
  },
});
