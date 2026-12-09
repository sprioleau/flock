import { describe, expect, it, vi } from "vitest";
import { selectRepresentativeSourceImages } from "./source-image-evidence";

const PAGE_COPY = "A real page paragraph with enough readable copy for deterministic extraction. ".repeat(8);

describe("selectRepresentativeSourceImages", () => {
  it("keeps at most five verified content images and excludes logos, icons, and dead assets", async () => {
    const html = `<!doctype html><html><head>
      <meta property="og:image" content="/social-card.jpg" />
    </head><body>
      <p>${PAGE_COPY}</p>
      <img src="/logo.svg" alt="Acme logo" width="240" height="80" />
      <img src="/icon.png" alt="Menu icon" width="32" height="32" />
      ${Array.from(
        { length: 7 },
        (_, index) =>
          `<img src="/work-${index + 1}.jpg" alt="Project ${index + 1}" width="${800 - index * 20}" height="500" />`,
      ).join("\n")}
    </body></html>`;
    const verifyImageUrl = vi.fn(async (url: string) => !url.endsWith("work-2.jpg"));

    const images = await selectRepresentativeSourceImages({
      html,
      finalUrl: "https://acme.test/portfolio",
      verifyImageUrl,
    });

    expect(images).toHaveLength(5);
    expect(images.map((image) => image.url)).not.toContain("https://acme.test/logo.svg");
    expect(images.map((image) => image.url)).not.toContain("https://acme.test/icon.png");
    expect(images.map((image) => image.url)).not.toContain("https://acme.test/work-2.jpg");
    expect(images[0]).toMatchObject({
      url: "https://acme.test/work-1.jpg",
      alt: "Project 1",
      width: 800,
      height: 500,
    });
    expect(verifyImageUrl).toHaveBeenCalled();
  });

  it("returns only real candidates when a page offers fewer than four", async () => {
    const html = `<!doctype html><html><body>
      <p>${PAGE_COPY}</p>
      <img src="/only.jpg" alt="Only project" width="640" height="480" />
    </body></html>`;

    const images = await selectRepresentativeSourceImages({
      html,
      finalUrl: "https://acme.test/",
      verifyImageUrl: async () => true,
    });

    expect(images).toEqual([
      {
        url: "https://acme.test/only.jpg",
        alt: "Only project",
        width: 640,
        height: 480,
      },
    ]);
  });

  it("does not let favicon metadata crowd five honest page images out of the content budget", async () => {
    const favicons = Array.from(
      { length: 10 },
      (_, index) =>
        `<link rel="icon" href="/favicons/favicon-${index + 1}.png" sizes="${index + 16}x${index + 16}" />`,
    ).join("\n");
    const pageImages = Array.from(
      { length: 5 },
      (_, index) =>
        `<img src="/product-${index + 1}.jpg" alt="Product screenshot ${index + 1}" width="1200" height="800" />`,
    ).join("\n");
    const html = `<!doctype html><html><head>
      <meta property="og:image" content="/social-card.jpg" />
      ${favicons}
    </head><body><main>
      <h1>Acme platform</h1>
      <p>${PAGE_COPY.repeat(40)}</p>
      ${pageImages}
    </main></body></html>`;

    const images = await selectRepresentativeSourceImages({
      html,
      finalUrl: "https://acme.test/",
      verifyImageUrl: async () => true,
    });

    expect(images).toHaveLength(5);
    expect(images.map((image) => image.url)).toEqual([
      "https://acme.test/product-1.jpg",
      "https://acme.test/product-2.jpg",
      "https://acme.test/product-3.jpg",
      "https://acme.test/product-4.jpg",
      "https://acme.test/product-5.jpg",
    ]);
  });

  it("excludes third-party integration marks while keeping first-party product artwork", async () => {
    const html = `<!doctype html><html><body><main>
      <h1>PostHog product analytics</h1>
      <p>${PAGE_COPY.repeat(20)}</p>
      <section aria-label="Product previews">
        <img src="/static/posthog-3000.png" alt="PostHog 3000 product launch" width="1200" height="800" />
        <img src="/static/hedgehog-support.png" alt="PostHog hedgehog helping a customer" width="800" height="800" />
      </section>
      <section aria-label="Integrations">
        <h2>Connect all your tools</h2>
        <a aria-label="Google Ads" href="/integrations/google-ads">
          <img src="/media/01J8ZYC2E4J4V5G1M3" width="40" height="40" />
        </a>
        <a aria-label="Stripe" href="/integrations/stripe">
          <img src="https://us.posthog.com/static/services/stripe.png" />
        </a>
        <a aria-label="GitHub" href="/integrations/github">
          <img src="/static/services/github.png" />
        </a>
      </section>
    </main></body></html>`;

    const images = await selectRepresentativeSourceImages({
      html,
      finalUrl: "https://posthog.com/",
      verifyImageUrl: async () => true,
    });

    expect(images.map((image) => image.url)).toEqual([
      "https://posthog.com/static/posthog-3000.png",
      "https://posthog.com/static/hedgehog-support.png",
    ]);
  });

  it("rejects compact service marks when only the asset path identifies the logo row", async () => {
    const html = `<!doctype html><html><body><main>
      <p>${PAGE_COPY.repeat(20)}</p>
      <img src="/static/product-tour.png" alt="PostHog product tour" width="1200" height="800" />
      <img src="https://us.posthog.com/static/services/stripe.png" />
      <img src="https://us.posthog.com/static/services/github.png" />
    </main></body></html>`;

    const images = await selectRepresentativeSourceImages({
      html,
      finalUrl: "https://posthog.com/",
      verifyImageUrl: async () => true,
    });

    expect(images.map((image) => image.url)).toEqual([
      "https://posthog.com/static/product-tour.png",
    ]);
  });
  it("reads lazy-loaded images whose src is only a placeholder", async () => {
    const placeholder = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
    const html = `<!doctype html><html><body>
      <p>${PAGE_COPY}</p>
      <img src="${placeholder}" data-src="//cdn.acme.test/hero.jpg" alt="Hero" width="1200" height="800" />
      <img src="${placeholder}" data-srcset="/small.jpg 400w, /large.jpg 1200w" alt="Large" width="1200" height="800" />
    </body></html>`;

    const images = await selectRepresentativeSourceImages({
      html,
      finalUrl: "https://acme.test/",
      verifyImageUrl: async () => true,
    });

    expect(images.map((image) => image.url)).toEqual([
      "https://cdn.acme.test/hero.jpg",
      "https://acme.test/large.jpg",
    ]);
  });

  describe("when the page has no readable body", () => {
    const NAV_ONLY = `<ul>${Array.from({ length: 6 }, (_, i) => `<li><a href="/p${i}">Link ${i}</a></li>`).join("")}</ul>`;

    it("falls back to the og:image, preferring it over twitter:image", async () => {
      const html = `<!doctype html><html><head>
        <meta property="og:image" content="/_next/image?url=%2Fshare.png&amp;w=675" />
        <meta name="twitter:image" content="/twitter.png" />
      </head><body>${NAV_ONLY}</body></html>`;
      const verifyImageUrl = vi.fn(async () => true);

      const images = await selectRepresentativeSourceImages({
        html,
        finalUrl: "https://kids.test/",
        verifyImageUrl,
      });

      expect(images).toEqual([{ url: "https://kids.test/_next/image?url=%2Fshare.png&w=675" }]);
    });

    it("uses twitter:image when there is no og:image", async () => {
      const html = `<html><head><meta name="twitter:image" content="https://kids.test/t.png" /></head><body>${NAV_ONLY}</body></html>`;

      const images = await selectRepresentativeSourceImages({
        html,
        finalUrl: "https://kids.test/",
        verifyImageUrl: async () => true,
      });

      expect(images.map((image) => image.url)).toEqual(["https://kids.test/t.png"]);
    });

    it("excludes a share image whose file name contains logo, even in a wrapped URL", async () => {
      const html = `<html><head><meta property="og:image" content="/_next/image?url=%2Fimages%2FKidsLogo.png&amp;w=675" /></head><body>${NAV_ONLY}</body></html>`;

      expect(
        await selectRepresentativeSourceImages({
          html,
          finalUrl: "https://kids.test/",
          verifyImageUrl: async () => true,
        }),
      ).toEqual([]);
    });

    it("still excludes a logo or icon share image and one that does not render", async () => {
      const logoHtml = `<html><head><meta property="og:image" content="/assets/logo.png" /></head><body>${NAV_ONLY}</body></html>`;
      const deadHtml = `<html><head><meta property="og:image" content="/share.png" /></head><body>${NAV_ONLY}</body></html>`;

      expect(
        await selectRepresentativeSourceImages({
          html: logoHtml,
          finalUrl: "https://kids.test/",
          verifyImageUrl: async () => true,
        }),
      ).toEqual([]);
      expect(
        await selectRepresentativeSourceImages({
          html: deadHtml,
          finalUrl: "https://kids.test/",
          verifyImageUrl: async () => false,
        }),
      ).toEqual([]);
    });
  });

  it("falls back to the share image when every body image is filtered out", async () => {
    const html = `<!doctype html><html><head><meta property="og:image" content="/share.jpg" /></head><body>
      <p>${PAGE_COPY}</p>
      <img src="/icon.png" alt="Menu icon" width="32" height="32" />
    </body></html>`;

    const images = await selectRepresentativeSourceImages({
      html,
      finalUrl: "https://acme.test/",
      verifyImageUrl: async () => true,
    });

    expect(images.map((image) => image.url)).toEqual(["https://acme.test/share.jpg"]);
  });
  it("finds content images that sit after many header images on a long page", async () => {
    const headerChrome = Array.from(
      { length: 20 },
      (_, index) => `<img src="/nav/menu-${index}.png" alt="Menu ${index}" width="24" height="24" />`,
    ).join("\n");
    const html = `<!doctype html><html><body>
      <header>${headerChrome}</header>
      <p>${PAGE_COPY.repeat(30)}</p>
      <img src="/shoe-1.jpg" alt="Shoe one" width="900" height="900" />
      <img src="/shoe-2.jpg" alt="Shoe two" width="900" height="900" />
      <img src="/shoe-3.jpg" alt="Shoe three" width="900" height="900" />
    </body></html>`;

    const images = await selectRepresentativeSourceImages({
      html,
      finalUrl: "https://acme.test/",
      verifyImageUrl: async () => true,
    });

    expect(images.map((image) => image.url)).toEqual([
      "https://acme.test/shoe-1.jpg",
      "https://acme.test/shoe-2.jpg",
      "https://acme.test/shoe-3.jpg",
    ]);
  });
  it("picks content images from a storefront page with too little prose to read", async () => {
    const html = `<!doctype html><html><head><meta property="og:image" content="/cdn/logo-seo.jpg" /></head><body>
      <nav><a href="/a">Shop</a><a href="/b">Sale</a></nav>
      <img src="//cdn.acme.test/hero.jpg?width=2560" alt="" width="2560" height="1442" />
      <img src="//cdn.acme.test/tile.jpg?width=1024" alt="" width="1024" height="1353" />
    </body></html>`;

    const images = await selectRepresentativeSourceImages({
      html,
      finalUrl: "https://acme.test/",
      verifyImageUrl: async () => true,
    });

    expect(images.map((image) => image.url)).toEqual([
      "https://cdn.acme.test/hero.jpg?width=2560",
      "https://cdn.acme.test/tile.jpg?width=1024",
    ]);
  });
});
