/*
  One-off: turn each pipeline result in scripts/demo-brands/output/<slug>.json
  into a static fixture module at src/lib/demo-brands/kits/<slug>.ts, with
  every logo and image URL pointing at the locally hosted copies under
  public/demo-brands/<slug>/.

  Usage (from apps/web, after the generate and download scripts):
    npx tsx scripts/demo-brands/write-demo-brand-fixtures.ts
*/
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadSharp } from "./load-sharp";
import type { BrandKit } from "../../src/lib/brand-kit";

const sharp = loadSharp();

type DemoImageRole = "hero" | "product" | "lifestyle" | "detail";

interface DemoBrandFixtureSpec {
  slug: string;
  name: string;
  sourceUrl: string;
  scrapeNote: string;
  logoFile: string;
  faviconFile: string;
  socialImageFile: string;
  tagline: string;
  products: string[];
  images: Array<{ file: string; alt: string; role: DemoImageRole }>;
}

const SPECS: DemoBrandFixtureSpec[] = [
  {
    slug: "patagonia",
    name: "Patagonia",
    sourceUrl: "https://www.patagonia.com.au/",
    scrapeNote:
      "www.patagonia.com served a site-wide maintenance page to every client when this was scraped (December 2026), so the kit comes from Patagonia's official Australian storefront.",
    logoFile: "logo.svg",
    faviconFile: "favicon.png",
    socialImageFile: "social-card.jpg",
    tagline: "Give ’em what they really want.",
    products: [
      "Torrentshell 3L Rain Jacket",
      "Lightweight Synchilla® Snap-T® Pullover",
      "Black Hole® Bags",
      "Yulex® Wetsuits",
      "Lightweight Fjord Flannel Shirt",
      "Baggies™ Shorts",
    ],
    images: [
      { file: "hero-surf.jpg", alt: "A surfer carves along the face of a turquoise wave", role: "hero" },
      { file: "hero-synchilla.jpg", alt: "A natural Synchilla Snap-T fleece pullover on a teal background", role: "hero" },
      { file: "lifestyle-canoes.jpg", alt: "A sailing outrigger canoe skims a calm shoreline", role: "lifestyle" },
      { file: "lifestyle-climbing.jpg", alt: "A climber reaches across an overhanging limestone wall", role: "lifestyle" },
      { file: "lifestyle-repair.jpg", alt: "A climber sorts gear in the back of a van", role: "lifestyle" },
      { file: "product-torrentshell.jpg", alt: "A model wears the men's Torrentshell 3L Rain Jacket in green", role: "product" },
      { file: "product-synchilla.jpg", alt: "A model wears the men's Lightweight Synchilla Snap-T Pullover", role: "product" },
      { file: "product-fjord-flannel.jpg", alt: "The men's Lightweight Fjord Flannel Shirt in blue plaid", role: "detail" },
    ],
  },
  {
    slug: "starbucks",
    name: "Starbucks",
    sourceUrl: "https://www.starbucks.com/",
    scrapeNote: "Scraped directly from www.starbucks.com (December 2026, holiday campaign).",
    logoFile: "logo.svg",
    faviconFile: "favicon.png",
    socialImageFile: "social-card.png",
    tagline: "It's a great day for coffee.",
    products: [
      "Snowcap Marshmallow Collection",
      "Sugar Plum Cheese Danish",
      "Snowman Cookie",
      "Cranberry Bliss Bar®",
      "Holiday Blend",
      "Starbucks® eGift Cards",
    ],
    images: [
      { file: "hero-holiday-cups.jpg", alt: "A trio of Starbucks holiday drinks in red cups against a red backdrop", role: "hero" },
      { file: "hero-snowcap-collection.jpg", alt: "Snowcap Marshmallow drinks with cookie topping on a sunny surface", role: "hero" },
      { file: "product-holiday-treats.jpg", alt: "A Sugar Plum Cheese Danish, Snowman Cookie and Cranberry Bliss Bar on a tray", role: "product" },
      { file: "lifestyle-starbucks-shop.jpg", alt: "A woman outside wearing a Bearista hoodie from Starbucks Shop", role: "lifestyle" },
      { file: "detail-holiday-blend.jpg", alt: "The Holiday Blend 2026 album cover with the Starbucks siren", role: "detail" },
      { file: "detail-egift-cards.jpg", alt: "Two holiday Starbucks eGift cards with a Christmas tree and sleeping pets", role: "detail" },
    ],
  },
  {
    slug: "allbirds",
    name: "Allbirds",
    sourceUrl: "https://www.allbirds.com/",
    scrapeNote: "Scraped directly from www.allbirds.com (December 2026, holiday campaign).",
    logoFile: "logo.svg",
    faviconFile: "favicon.png",
    socialImageFile: "social-card.jpg",
    tagline: "Gifts they'll actually wear.",
    products: [
      "Runner NZ Slip On",
      "Tree Runner NZ",
      "Canvas Cruiser",
      "Wool Cruiser Waterproof",
      "Terralux™ Collection",
      "Cruiser Slip On",
    ],
    images: [
      { file: "hero-holiday-gifts.jpg", alt: "Allbirds sneakers and slip-ons among wrapped holiday gifts on a red background", role: "hero" },
      { file: "lifestyle-cruiser.jpg", alt: "A man relaxes on a patio chair wearing Cruisers in Shadow Blue", role: "lifestyle" },
      { file: "lifestyle-terralux.jpg", alt: "Terralux shoes resting on a stack of well-worn books", role: "lifestyle" },
      { file: "lifestyle-wool-cruiser-waterproof.jpg", alt: "A woman with an umbrella wears black Wool Cruiser Waterproof shoes", role: "lifestyle" },
      { file: "product-runner-nz-slip-on.jpg", alt: "The Runner NZ Slip On in Mushroom", role: "product" },
      { file: "product-canvas-cruiser.jpg", alt: "The women's Canvas Cruiser in Sea Spray", role: "product" },
    ],
  },
];

function toLocalUrl(slug: string, file: string): string {
  return `/demo-brands/${slug}/${file}`;
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function toTypeScriptLiteral(value: unknown, depth: number): string {
  const indent = "  ".repeat(depth);
  const childIndent = "  ".repeat(depth + 1);
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return "[]";
    }
    return `[\n${value.map((item) => `${childIndent}${toTypeScriptLiteral(item, depth + 1)},`).join("\n")}\n${indent}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).filter(([, entryValue]) => entryValue !== undefined);
    if (entries.length === 0) {
      return "{}";
    }
    return `{\n${entries
      .map(([key, entryValue]) => `${childIndent}${IDENTIFIER.test(key) ? key : JSON.stringify(key)}: ${toTypeScriptLiteral(entryValue, depth + 1)},`)
      .join("\n")}\n${indent}}`;
  }
  return JSON.stringify(value);
}

async function main() {
  const webRoot = path.resolve(__dirname, "../..");
  for (const spec of SPECS) {
    const generated = JSON.parse(readFileSync(path.join(__dirname, "output", `${spec.slug}.json`), "utf8")) as BrandKit;
    const publicDir = path.join(webRoot, "public/demo-brands", spec.slug);
    for (const file of [spec.logoFile, spec.faviconFile, spec.socialImageFile]) {
      if (!existsSync(path.join(publicDir, file))) {
        throw new Error(`Missing ${spec.slug}/${file}`);
      }
    }
    const images = [];
    for (const image of spec.images) {
      const metadata = await sharp(path.join(publicDir, image.file)).metadata();
      images.push({ src: toLocalUrl(spec.slug, image.file), alt: image.alt, width: metadata.width, height: metadata.height, role: image.role });
    }
    /*
      sourceImages is deliberately left off: the save contract only accepts
      absolute http(s) URLs there, so the local copies live in `images` and
      index.ts can project them onto an origin when a save needs them.
    */
    const { sourceImages: _droppedSourceImages, sourceScreenshot: _droppedScreenshot, ...rest } = generated;
    const kit: BrandKit = {
      ...rest,
      name: spec.name,
      sourceUrl: spec.sourceUrl,
      logoUrl: toLocalUrl(spec.slug, spec.logoFile),
      faviconUrl: toLocalUrl(spec.slug, spec.faviconFile),
      socialImageUrl: toLocalUrl(spec.slug, spec.socialImageFile),
      isStarterKit: false,
    };
    const orderedKit = {
      sourceUrl: kit.sourceUrl,
      name: kit.name,
      isStarterKit: kit.isStarterKit,
      fonts: kit.fonts,
      logoUrl: kit.logoUrl,
      faviconUrl: kit.faviconUrl,
      socialImageUrl: kit.socialImageUrl,
      socialLinks: kit.socialLinks,
      colors: kit.colors,
      toneOfVoice: kit.toneOfVoice,
      emailDesignDoc: kit.emailDesignDoc,
      imageStyleDoc: kit.imageStyleDoc,
      variations: kit.variations,
    };
    const source = `import type { BrandKit } from "@/lib/brand-kit";
import type { DemoBrandImage } from "./types";

/*
  ${spec.name} demo brand kit. Generated by the app's own brand-kit pipeline
  (generateBrandKit) from ${spec.sourceUrl}, then rewritten by
  scripts/demo-brands/write-demo-brand-fixtures.ts so every asset URL points
  at the local copy under public/demo-brands/${spec.slug}/.
  ${spec.scrapeNote}
*/

export const slug = ${JSON.stringify(spec.slug)};

export const name = ${JSON.stringify(spec.name)};

export const tagline = ${JSON.stringify(spec.tagline)};

export const products: string[] = ${toTypeScriptLiteral(spec.products, 0)};

export const images: DemoBrandImage[] = ${toTypeScriptLiteral(images, 0)};

export const kit: BrandKit = ${toTypeScriptLiteral(orderedKit, 0)};
`;
    writeFileSync(path.join(webRoot, "src/lib/demo-brands/kits", `${spec.slug}.ts`), source);
    console.log(`[${spec.slug}] wrote fixture with ${images.length} images`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
