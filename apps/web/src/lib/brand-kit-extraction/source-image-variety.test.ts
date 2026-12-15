import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { selectRepresentativeSourceImages } from "./source-image-evidence";
import type { SupplementalTextFetcher } from "./supplemental-image-pages";

const STOREFRONT_HTML = readFileSync(
  join(__dirname, "__tests__/fixtures/storefront-image-grid.html"),
  "utf8",
);

function isBeanTile(url: string): boolean {
  return /-bean\.jpg/.test(url);
}

describe("selectRepresentativeSourceImages variety", () => {
  it("mixes the hero, recipe and people photos in instead of five tiles from one product grid", async () => {
    const images = await selectRepresentativeSourceImages({
      html: STOREFRONT_HTML,
      finalUrl: "https://pantry.test/",
      verifyImageUrl: async () => true,
    });
    const urls = images.map((image) => image.url);

    expect(images).toHaveLength(5);
    expect(urls.filter(isBeanTile).length).toBeLessThanOrEqual(2);
    expect(urls.some((url) => url.includes("HOLIDAY-HERO"))).toBe(true);
    expect(urls.some((url) => url.includes("/articles/"))).toBe(true);
    expect(urls.some((url) => url.includes("growers-team"))).toBe(true);
  });

  it("drops divider strips, blank spacers, tracking pixels and brand symbols even when nothing else is left", async () => {
    const html = `<html><body>
      <img src="/cdn/shop/files/wave-divider.png?width=3840" alt="" width="9984" height="678" />
      <img src="/cdn/shop/files/BLANK.png?width=3840" alt="" width="4800" height="4800" />
      <img src="https://www.facebook.com/tr?id=1&amp;ev=PageView" alt="" width="120" height="120" />
      <img src="/cdn/shop/files/PANTRY_SYMBOL_WHITE.svg?width=758" alt="" width="758" height="1080" />
      <img src="/cdn/shop/files/roaster.jpg?width=900" alt="The roaster" width="900" height="900" />
    </body></html>`;

    const images = await selectRepresentativeSourceImages({
      html,
      finalUrl: "https://pantry.test/",
      verifyImageUrl: async () => true,
    });

    expect(images.map((image) => image.url)).toEqual(["https://pantry.test/cdn/shop/files/roaster.jpg?width=900"]);
  });

  it("keeps one rendition of a picture served at two sizes, the larger one", async () => {
    const html = `<html><body>
      <img src="https://shop.test/cdn/shop/files/lima.jpg?width=400" alt="Lima" width="400" height="300" />
      <img src="https://shop.test/cdn/shop/files/lima.jpg?width=1000" alt="Lima" width="1000" height="750" />
    </body></html>`;

    const images = await selectRepresentativeSourceImages({
      html,
      finalUrl: "https://shop.test/",
      verifyImageUrl: async () => true,
    });

    expect(images).toEqual([
      { url: "https://shop.test/cdn/shop/files/lima.jpg?width=1000", alt: "Lima", width: 1000, height: 750 },
    ]);
  });

  it("asks the Shopify image CDN for an email-sized file and reports the scaled size", async () => {
    const images = await selectRepresentativeSourceImages({
      html: STOREFRONT_HTML,
      finalUrl: "https://pantry.test/",
      verifyImageUrl: async () => true,
    });
    const hero = images.find((image) => image.url.includes("HOLIDAY-HERO"));

    expect(hero).toEqual({
      url: "https://pantry.test/cdn/shop/files/HOLIDAY-HERO.png?v=1&width=1200",
      width: 1200,
      height: 724,
    });
  });

  it("still returns five shots when a single product grid is all the page has", async () => {
    const shoes = Array.from(
      { length: 6 },
      (_, index) => `<img src="/shoes/runner-${index + 1}.jpg" alt="Runner ${index + 1}" width="900" height="900" />`,
    ).join("");

    const images = await selectRepresentativeSourceImages({
      html: `<html><body>${shoes}</body></html>`,
      finalUrl: "https://shoes.test/",
      verifyImageUrl: async () => true,
    });

    expect(images.map((image) => image.url)).toEqual([
      "https://shoes.test/shoes/runner-1.jpg",
      "https://shoes.test/shoes/runner-2.jpg",
      "https://shoes.test/shoes/runner-3.jpg",
      "https://shoes.test/shoes/runner-4.jpg",
      "https://shoes.test/shoes/runner-5.jpg",
    ]);
  });

  it("prefers another product over a second shot of a product already chosen", async () => {
    const html = `<html><body>
      <img src="/p/havoc-front.jpg" alt="Holiday Havoc" width="900" height="900" />
      <img src="/p/havoc-back.jpg" alt="Holiday Havoc" width="900" height="900" />
      <img src="/p/sumatra-front.jpg" alt="Sumatra" width="900" height="900" />
    </body></html>`;

    const images = await selectRepresentativeSourceImages({
      html,
      finalUrl: "https://coffee.test/",
      verifyImageUrl: async () => true,
    });

    expect(images.map((image) => image.url)).toEqual([
      "https://coffee.test/p/havoc-front.jpg",
      "https://coffee.test/p/sumatra-front.jpg",
      "https://coffee.test/p/havoc-back.jpg",
    ]);
  });
});

describe("selectRepresentativeSourceImages same-site crawl", () => {
  const THIN_STOREFRONT = `<html><head><link rel="stylesheet" href="//cdn.shopify.com/s/theme.css" /></head><body>
    <nav><a href="/pages/about">Our story</a><a href="https://elsewhere.test/about">Partner</a></nav>
    <img src="/cdn/shop/files/bag.jpg?width=900" alt="Signature blend" width="900" height="900" />
  </body></html>`;
  const ABOUT_PAGE = `<html><body><h1>Our roastery</h1>
    <img src="/cdn/shop/files/roastery-floor.jpg?width=1200" alt="The roastery floor" width="1200" height="800" />
    <img src="/cdn/shop/files/cupping-team.jpg?width=1000" alt="Our team cupping coffee" width="1000" height="1250" />
  </body></html>`;
  const PRODUCT_FEED = JSON.stringify({
    products: [
      { title: "Brew kettle", images: [{ src: "https://cdn.shopify.com/s/files/kettle.jpg", width: 1600, height: 1200 }] },
    ],
  });

  function createSiteFetcher(robots: string): ReturnType<typeof vi.fn<SupplementalTextFetcher>> {
    return vi.fn<SupplementalTextFetcher>(async ({ url }) => {
      if (url === "https://roaster.test/robots.txt") return robots;
      if (url === "https://roaster.test/pages/about") return ABOUT_PAGE;
      if (url.startsWith("https://roaster.test/products.json")) return PRODUCT_FEED;
      return null;
    });
  }

  it("reads the about page and the store's product feed when the homepage is thin", async () => {
    const fetchSupplementalText = createSiteFetcher("User-agent: *\nDisallow: /checkout");

    const images = await selectRepresentativeSourceImages({
      html: THIN_STOREFRONT,
      finalUrl: "https://roaster.test/",
      verifyImageUrl: async () => true,
      fetchSupplementalText,
    });
    const urls = images.map((image) => image.url);

    expect(urls).toContain("https://roaster.test/cdn/shop/files/roastery-floor.jpg?width=1200");
    expect(urls).toContain("https://roaster.test/cdn/shop/files/cupping-team.jpg?width=1000");
    expect(urls).toContain("https://cdn.shopify.com/s/files/kettle.jpg?width=1200");
    expect(fetchSupplementalText).toHaveBeenCalledTimes(3);
    for (const [{ url }] of fetchSupplementalText.mock.calls) {
      expect(new URL(url).origin).toBe("https://roaster.test");
    }
  });

  it("skips a page that robots.txt disallows for every agent", async () => {
    const fetchSupplementalText = createSiteFetcher("User-agent: *\nDisallow: /pages/");

    const images = await selectRepresentativeSourceImages({
      html: THIN_STOREFRONT,
      finalUrl: "https://roaster.test/",
      verifyImageUrl: async () => true,
      fetchSupplementalText,
    });

    expect(fetchSupplementalText.mock.calls.map(([{ url }]) => url)).not.toContain(
      "https://roaster.test/pages/about",
    );
    expect(images.map((image) => image.url).join(" ")).not.toContain("roastery-floor");
  });

  it("makes no extra requests when the homepage already shows enough variety", async () => {
    const fetchSupplementalText = createSiteFetcher("");

    await selectRepresentativeSourceImages({
      html: STOREFRONT_HTML,
      finalUrl: "https://pantry.test/",
      verifyImageUrl: async () => true,
      fetchSupplementalText,
    });

    expect(fetchSupplementalText).not.toHaveBeenCalled();
  });
});
