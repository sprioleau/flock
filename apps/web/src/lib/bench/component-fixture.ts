import type { EmailDocument } from "@flock/email-sdk";
import { compileEditScript, fromMarkup } from "@flock/markup";

/*
  The component-instances fixture (FLOCK_COMPONENT_INSTANCES): one email
  with heavy repetition, written two ways.

  - repeated: a header, a six-product grid (three sections, each a row of
    two product columns), three story rows (photo beside headline, blurb
    and link) and a footer, every block written out in full;
  - instances: the same email after the edit script a model would write,
    making the first product row and the first story row components and
    turning the others into <use> instances that carry only their words,
    photos and links.

  Both render to the same HTML (component-fixture.test.ts checks it), so
  the scoreboard compares two spellings of one email.
*/

interface Product {
  slug: string;
  name: string;
  detail: string;
}

interface Story {
  slug: string;
  headline: string;
  blurb: string;
}

const IMAGE_ROOT = "https://images.northshore-roasters.example/catalog";
const SHOP_ROOT = "https://northshore-roasters.example";

const PRODUCTS: readonly Product[] = [
  { slug: "house-blend", name: "House Blend", detail: "Milk chocolate, toasted almond · $18" },
  { slug: "ridge-decaf", name: "Ridge Decaf", detail: "Swiss water process, cocoa · $19" },
  { slug: "huila-reserve", name: "Huila Reserve", detail: "Red apple, panela, honey · $24" },
  { slug: "kenya-aa", name: "Kenya AA", detail: "Blackcurrant, grapefruit · $26" },
  { slug: "cold-brew-pack", name: "Cold Brew Pack", detail: "Six coarse-ground pouches · $22" },
  { slug: "pour-over-kit", name: "Pour-Over Kit", detail: "Dripper, filters, scoop · $38" },
];

const STORIES: readonly Story[] = [
  {
    slug: "meet-the-growers",
    headline: "Meet the growers in Huila",
    blurb: "Three families, one valley and the washing station that changed their harvest.",
  },
  {
    slug: "roast-day",
    headline: "What happens on roast day",
    blurb: "From green sacks at dawn to sealed bags by lunch: a Tuesday at the roastery.",
  },
  {
    slug: "brew-better",
    headline: "Brew a better cup at home",
    blurb: "Grind size, water temperature and the one scale habit that fixes sour coffee.",
  },
];

function productColumn({ product, side, row }: { product: Product; side: "a" | "b"; row: number }): string {
  const key = `${side}${String(row).padStart(3, "0")}`;
  return `<column id=col_${key} widthPercent=50>
        <image id=img_${key} src="${IMAGE_ROOT}/${product.slug}.jpg" alt="${product.name}, 12 oz bag" width=260 borderRadius=8 />
        <text id=txt_${key} textAlign=center><h3>${product.name}</h3><p>${product.detail}</p></text>
        <button id=btn_${key} href="${SHOP_ROOT}/products/${product.slug}" align=center backgroundColor=#2b4a3f borderRadius=24>Shop now</button>
      </column>`;
}

function productRow(row: number): string {
  const key = String(row).padStart(2, "0");
  return `<section id=sec_pr${key} paddingTop=16 paddingBottom=16>
    <row id=row_pr${key}>
      ${productColumn({ product: PRODUCTS[(row - 1) * 2]!, side: "a", row })}
      ${productColumn({ product: PRODUCTS[(row - 1) * 2 + 1]!, side: "b", row })}
    </row>
  </section>`;
}

function storyRow(index: number): string {
  const story = STORIES[index - 1]!;
  const key = String(index).padStart(2, "0");
  return `<section id=sec_st${key} paddingTop=24 paddingBottom=24 innerBackgroundColor=#f6f1ea>
    <row id=row_st${key}>
      <column id=col_si${key} widthPercent=40>
        <image id=img_st${key} src="${IMAGE_ROOT}/stories/${story.slug}.jpg" alt="${story.headline}" width=220 borderRadius=4 />
      </column>
      <column id=col_sx${key} widthPercent=60>
        <text id=txt_st${key}><h2>${story.headline}</h2><p>${story.blurb}</p></text>
        <link id=lnk_st${key} href="${SHOP_ROOT}/journal/${story.slug}">Read the story</link>
      </column>
    </row>
  </section>`;
}

export const REPEATED_MARKUP = `<email paragraphTextColor=#2a2522 emailBackgroundColor=#efe9e1>
  <section id=sec_head paddingTop=32>
    <image id=img_logo src="${IMAGE_ROOT}/brand/logo.png" alt="Northshore Roasters logo" width=160 align=center />
    <text id=txt_head textAlign=center><h1>New on the shelf</h1><p>Six fresh arrivals and three stories from the roastery.</p></text>
  </section>
  ${[1, 2, 3].map(productRow).join("\n  ")}
  ${[1, 2, 3].map(storyRow).join("\n  ")}
  <section id=sec_foot>
    <text id=txt_foot textAlign=center><p>Northshore Roasters · 12 Harbor Street, Duluth MN · <a href="${SHOP_ROOT}/unsubscribe">Unsubscribe</a></p></text>
  </section>
</email>`;

function productOverrides({ product, side }: { product: Product; side: "a" | "b" }): string {
  const base = `${side}001`;
  return `img_${base}.src="${IMAGE_ROOT}/${product.slug}.jpg" img_${base}.alt="${product.name}, 12 oz bag" btn_${base}.href="${SHOP_ROOT}/products/${product.slug}"`;
}

function productTexts({ product, side }: { product: Product; side: "a" | "b" }): string {
  return `<text ref=txt_${side}001><h3>${product.name}</h3><p>${product.detail}</p></text>`;
}

function productUse(row: number): string {
  const key = String(row).padStart(2, "0");
  const left = PRODUCTS[(row - 1) * 2]!;
  const right = PRODUCTS[(row - 1) * 2 + 1]!;
  return `replace sec_pr${key} <use id=sec_pr${key} component=cmp_prod ${productOverrides({ product: left, side: "a" })} ${productOverrides({ product: right, side: "b" })}>${productTexts({ product: left, side: "a" })}${productTexts({ product: right, side: "b" })}</use>`;
}

function storyUse(index: number): string {
  const story = STORIES[index - 1]!;
  const key = String(index).padStart(2, "0");
  return `replace sec_st${key} <use id=sec_st${key} component=cmp_stry img_st01.src="${IMAGE_ROOT}/stories/${story.slug}.jpg" img_st01.alt="${story.headline}" lnk_st01.href="${SHOP_ROOT}/journal/${story.slug}"><text ref=txt_st01><h2>${story.headline}</h2><p>${story.blurb}</p></text></use>`;
}

/*
  The script that turns the repeated email into components and instances.
*/
export const COMPONENTIZE_SCRIPT = [
  `component sec_pr01 id=cmp_prod name="Product pair"`,
  productUse(2),
  productUse(3),
  `component sec_st01 id=cmp_stry name="Story row"`,
  storyUse(2),
  storyUse(3),
].join("\n");

export function buildRepeatedDocument(): EmailDocument {
  return fromMarkup(REPEATED_MARKUP);
}

export function buildInstancesDocument(): EmailDocument {
  const compiled = compileEditScript({ doc: buildRepeatedDocument(), script: COMPONENTIZE_SCRIPT });
  if (!compiled.isOk) throw new Error(`component fixture: ${compiled.error.source}: ${compiled.error.message}`);
  return compiled.doc;
}

/*
  One request against each spelling: "make every Shop now button say Add to
  bag and go black". The repeated email needs one line per button; the
  component email changes the base once per product column.
*/
export const RELABEL_SCRIPT_REPEATED = [1, 2, 3]
  .flatMap((row) => ["a", "b"].map((side) => `set btn_${side}${String(row).padStart(3, "0")} label="Add to bag" backgroundColor=#111111`))
  .join("\n");

export const RELABEL_SCRIPT_INSTANCES = ["a", "b"]
  .map((side) => `set cmp_prod/btn_${side}001 label="Add to bag" backgroundColor=#111111`)
  .join("\n");
