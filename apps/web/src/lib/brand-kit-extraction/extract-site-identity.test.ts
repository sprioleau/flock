/*
  The one real gap in social-link extraction (brand-kit-user-control §7.1).

  The owner's instinct was "Open Graph should be the primary source". Open
  Graph has no property for profile links, so the shipped ladder is JSON-LD
  `Organization.sameAs` then footer/nav anchors — which honors the real
  intent. But `twitter:site` / `twitter:creator` ARE OG-family meta tags that
  do encode a social identity, and nothing mined them.

  They carry a HANDLE, not a URL, so using them means synthesizing a URL the
  page never printed. That is why the rung sits LAST: it only ever fills a
  gap, and anything the brand actually published wins.
*/
import { describe, expect, it } from "vitest";
import {
  buildXProfileUrlFromHandle,
  extractSiteIdentity,
  MAX_LOGO_VARIANTS,
} from "./extract-site-identity";

const BASE_URL = "https://acme.test/";

function identityFor(bodyAndHead: string) {
  return extractSiteIdentity({
    html: `<!doctype html><html><head><title>Acme</title>${bodyAndHead}</html>`,
    baseUrl: BASE_URL,
  });
}

describe("favicon identity evidence", () => {
  it("keeps an explicit favicon separate when a masthead logo exists", () => {
    const identity = identityFor(
      '<link rel="icon" href="/favicon.svg" /></head><body><header><img src="/logo.png" alt="Acme logo" /></header></body>',
    );
    expect(identity.logoUrl).toBe("https://acme.test/logo.png");
    expect(identity.faviconUrl).toBe("https://acme.test/favicon.svg");
  });
});

describe("masthead logo inside a logo-labeled wrapper", () => {
  it("takes the SVG a logo-labeled heading wraps, not an icon that comes first", () => {
    const identity = identityFor(
      '</head><body><header><svg width="13" height="16" class="icon icon-pin"><path d="M1 1h11v14H1z"></path></svg>' +
        `<h1 class="header__logo"><span class="header__logo-icon"><svg width="123" height="23" viewBox="0 0 123 23">${'<path d="M1 1h121v21H1z"></path>'.repeat(900)}</svg></span></h1></header></body>`,
    );
    expect(Buffer.from((identity.logoUrl ?? "").split(",")[1] ?? "", "base64").toString("utf-8")).toContain('width="123"');
  });

  it("finds the logo in a header drawn with a section after a long menu", () => {
    const menu = '<a href="/men">Men</a>'.repeat(1700);
    const identity = identityFor(
      `</head><body><section class="header "><div class="header__menu">${menu}</div>` +
        `<h1 class="header__logo"><svg width="123" height="23" viewBox="0 0 123 23">${'<path d="M1 1h121v21H1z"></path>'.repeat(900)}</svg></h1></section></body>`,
    );
    expect(identity.logoUrl?.startsWith("data:image/svg+xml")).toBe(true);
  });

  it("writes an inline SVG the page left loose as markup an image can render", () => {
    const identity = identityFor(
      '</head><body><header><h1 class="site-logo"><svg width="40" height="20" viewbox="0 0 40 20"><path fill-rule="evenodd" a d="M1 1h38v18H1z"><path d="M2 2h4v4H2z"></svg></h1></header></body>',
    );
    const markup = Buffer.from((identity.logoUrl ?? "").split(",")[1] ?? "", "base64").toString("utf-8");
    expect(markup).toContain('viewBox="0 0 40 20"');
    expect(markup).toContain('a=""');
    expect(markup.match(/<path/g)).toHaveLength(2);
    expect(markup.match(/<\/path>/g)).toHaveLength(2);
  });

  it("keeps the masthead logo as a fallback when the page also declares a logo", () => {
    const identity = identityFor(
      '<script type="application/ld+json">{"@type":"Organization","logo":"https://cdn.example/logo.png"}</script></head>' +
        '<body><header><a href="/"><img src="/brand/wordmark.png" alt="Acme" /></a></header></body>',
    );
    expect(identity.logoUrl).toBe("https://cdn.example/logo.png");
    expect(identity.logoFallbackUrls).toEqual(["https://acme.test/brand/wordmark.png"]);
  });
});

describe("masthead logo without a logo label", () => {
  const CLOSE_ICON = '<svg viewBox="0 0 24 24"><path d="M8 7L17 16"></path></svg>';
  const WORDMARK = '<svg width="74" height="24" viewBox="0 0 74 24"><path d="M1 1h72v22H1z"></path></svg>';

  function decodeSvgLogo(logoUrl: string | null): string {
    return Buffer.from((logoUrl ?? "").split(",")[1] ?? "", "base64").toString("utf-8");
  }

  it("takes the SVG in the home link over a menu button's close icon", () => {
    const identity = identityFor(
      `</head><body><header><nav><button aria-label="Open main menu">${CLOSE_ICON}</button>` +
        `<a href="https://acme.test/" title="Acme">${WORDMARK}</a></nav></header></body>`,
    );
    expect(decodeSvgLogo(identity.logoUrl)).toContain('viewBox="0 0 74 24"');
  });

  it("never uses an icon inside a button, even with no home link", () => {
    const identity = identityFor(
      `</head><body><header><button>${CLOSE_ICON}</button><span>${WORDMARK}</span></header></body>`,
    );
    expect(decodeSvgLogo(identity.logoUrl)).toContain('viewBox="0 0 74 24"');
  });

  it("ignores links to other pages when looking for the home link", () => {
    const identity = identityFor(
      `</head><body><header><a href="/cart">${CLOSE_ICON}</a><a href="/">${WORDMARK}</a></header></body>`,
    );
    expect(decodeSvgLogo(identity.logoUrl)).toContain('viewBox="0 0 74 24"');
  });
});

describe("buildXProfileUrlFromHandle", () => {
  it("accepts a handle with or without the @", () => {
    expect(buildXProfileUrlFromHandle("@acme")).toBe("https://x.com/acme");
    expect(buildXProfileUrlFromHandle("acme")).toBe("https://x.com/acme");
    expect(buildXProfileUrlFromHandle("  @acme_hq ")).toBe("https://x.com/acme_hq");
  });

  it("rejects anything that isn't a real handle", () => {
    expect(buildXProfileUrlFromHandle("")).toBeNull();
    expect(buildXProfileUrlFromHandle("@")).toBeNull();
    expect(buildXProfileUrlFromHandle("not a handle")).toBeNull();
    expect(buildXProfileUrlFromHandle("https://x.com/acme")).toBeNull();
    expect(buildXProfileUrlFromHandle("a".repeat(16))).toBeNull(); /* 15 max */
  });
});

describe("twitter:site / twitter:creator as the last social rung", () => {
  it("mines twitter:site when the page publishes no X link anywhere", () => {
    const identity = identityFor('<meta name="twitter:site" content="@acme" /></head><body></body>');
    expect(identity.socialLinks).toEqual([{ platform: "x", url: "https://x.com/acme" }]);
  });

  it("falls back to twitter:creator", () => {
    const identity = identityFor(
      '<meta name="twitter:creator" content="@acme_founder" /></head><body></body>',
    );
    expect(identity.socialLinks).toEqual([{ platform: "x", url: "https://x.com/acme_founder" }]);
  });

  it("NEVER overrides a URL the brand actually published (sameAs wins)", () => {
    const identity = identityFor(
      `<meta name="twitter:site" content="@marketing_handle" />
       <script type="application/ld+json">
         {"@type":"Organization","name":"Acme","sameAs":["https://twitter.com/acme"]}
       </script></head><body></body>`,
    );
    /*
      The published host is preserved verbatim — we never rewrite twitter.com
      to x.com — and the synthesized handle URL is discarded.
    */
    expect(identity.socialLinks).toEqual([{ platform: "x", url: "https://twitter.com/acme" }]);
  });

  it("NEVER overrides a footer anchor either", () => {
    const identity = identityFor(
      `<meta name="twitter:site" content="@marketing_handle" /></head>
       <body><footer><a href="https://x.com/acme">Follow us</a></footer></body>`,
    );
    expect(identity.socialLinks).toEqual([{ platform: "x", url: "https://x.com/acme" }]);
  });

  it("leaves other platforms alone and ignores a junk handle", () => {
    const identity = identityFor(
      `<meta name="twitter:site" content="summary_large_image" /></head>
       <body><footer><a href="https://linkedin.com/company/acme">LinkedIn</a></footer></body>`,
    );
    expect(identity.socialLinks).toEqual([
      { platform: "linkedin", url: "https://linkedin.com/company/acme" },
    ]);
  });
});

/*
  Every distinct logo variant the site ships, not just the one primary.

  The primary stays exactly what the ladder above picks (variants are
  additive); the rest are classified from evidence on the page — fill colors,
  the background they sit on, file names, and where they were found.
*/
describe("logo variants", () => {
  const HEADER_WORDMARK =
    '<svg width="120" height="32" viewBox="0 0 120 32"><path fill="#212121" d="M0 0h120v32H0z"></path></svg>';
  const FOOTER_WHITE_WORDMARK =
    '<svg width="120" height="32" viewBox="0 0 120 32"><path fill="#ffffff" d="M0 0h120v32H0z"></path></svg>';
  const APPLE_TOUCH_ICON = '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />';

  function serialized(svg: string): string {
    const standalone = svg.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    return `data:image/svg+xml;base64,${Buffer.from(standalone, "utf-8").toString("base64")}`;
  }

  const THREE_VARIANT_PAGE =
    `${APPLE_TOUCH_ICON}</head><body>` +
    `<header><nav><a href="/" aria-label="Acme home">${HEADER_WORDMARK}</a><a href="/cart">Cart</a></nav></header>` +
    `<main><p>Hello</p></main>` +
    `<footer style="background-color:#212121"><a href="/">${FOOTER_WHITE_WORDMARK}</a></footer></body>`;

  it("finds the header wordmark, the white footer version and the apple-touch-icon", () => {
    const identity = identityFor(THREE_VARIANT_PAGE);
    expect(identity.logoVariants).toEqual([
      { url: serialized(HEADER_WORDMARK), kind: "primary", background: "light", source: "header" },
      { url: serialized(FOOTER_WHITE_WORDMARK), kind: "inverse", background: "dark", source: "footer" },
      { url: "https://acme.test/apple-touch-icon.png", kind: "mark", source: "icon" },
    ]);
  });

  it("keeps the primary logo exactly as before", () => {
    const identity = identityFor(THREE_VARIANT_PAGE);
    expect(identity.logoUrl).toBe(serialized(HEADER_WORDMARK));
    expect(identity.logoVariants[0]?.url).toBe(identity.logoUrl);
  });

  it("collapses the same logo found in several places", () => {
    const identity = identityFor(
      `<link rel="icon" type="image/svg+xml" href="/logo.svg" />` +
        `<script type="application/ld+json">{"@type":"Organization","logo":"https://acme.test/logo.svg?v=3"}</script>` +
        `</head><body>` +
        `<header><a href="/"><img src="/logo.svg" alt="Acme logo" /></a>` +
        `<nav class="mobile-menu"><a href="/">${HEADER_WORDMARK}</a></nav></header>` +
        `<nav><a href="https://acme.test/">${HEADER_WORDMARK.replace("><path", ">\n  <path")}</a></nav>` +
        `<footer><a href="/"><img src="/logo.svg?v=3" alt="Acme logo" /></a></footer></body>`,
    );
    const urls = identity.logoVariants.map((variant) => variant.url);
    expect(identity.logoUrl).toBe("https://acme.test/logo.svg?v=3");
    expect(urls).toEqual(["https://acme.test/logo.svg?v=3", serialized(HEADER_WORDMARK)]);
    expect(identity.logoVariants[0]?.kind).toBe("primary");
  });

  it("reads inverse versions from the file name and treats a square SVG as a mark", () => {
    const identity = identityFor(
      `</head><body><header><a href="/"><img src="/assets/logo.png" alt="Acme logo" /></a>` +
        `<a href="/" class="site-mark"><svg viewBox="0 0 32 32"><circle fill="#212121" cx="16" cy="16" r="16"></circle></svg></a></header>` +
        `<footer><img class="footer-logo" src="/assets/logo-white.png" alt="Acme" /></footer></body>`,
    );
    expect(identity.logoVariants.map(({ kind, source }) => ({ kind, source }))).toEqual([
      { kind: "primary", source: "header" },
      { kind: "mark", source: "header" },
      { kind: "inverse", source: "footer" },
    ]);
    expect(identity.logoVariants[2]).toMatchObject({
      url: "https://acme.test/assets/logo-white.png",
      background: "dark",
    });
  });

  it("labels a different JSON-LD logo as a wordmark and ignores footer partner badges", () => {
    const identity = identityFor(
      `<script type="application/ld+json">{"@type":"Organization","logo":{"@type":"ImageObject","url":"/brand/acme-wordmark.png"}}</script>` +
        `</head><body><header><a href="/"><img src="/brand/acme-header.png" alt="Acme logo" /></a></header>` +
        `<footer><a href="https://partner.test/"><img src="/badges/partner.png" alt="Partner" /></a></footer></body>`,
    );
    expect(identity.logoUrl).toBe("https://acme.test/brand/acme-wordmark.png");
    expect(identity.logoVariants.map(({ url, kind }) => ({ url, kind }))).toEqual([
      { url: "https://acme.test/brand/acme-wordmark.png", kind: "primary" },
      { url: "https://acme.test/brand/acme-header.png", kind: "wordmark" },
    ]);
  });

  it("caps the number of variants and never emits a blocked URL", () => {
    const manyImages = Array.from(
      { length: 10 },
      (_, index) => `<img class="logo" src="/logo-${index}.png" alt="Acme logo" />`,
    ).join("");
    const identity = identityFor(
      `${APPLE_TOUCH_ICON}</head><body><header>${manyImages}<img class="logo" src="http://127.0.0.1/logo.png" /></header></body>`,
    );
    expect(identity.logoVariants).toHaveLength(MAX_LOGO_VARIANTS);
    expect(identity.logoVariants.some((variant) => variant.url.includes("127.0.0.1"))).toBe(false);
    /*
      The site icon keeps its slot even when the header is crowded.
    */
    expect(identity.logoVariants.at(-1)).toMatchObject({ kind: "mark", source: "icon" });
  });

  it("is empty when the page has no logo at all", () => {
    expect(identityFor("</head><body><p>Nothing here</p></body>").logoVariants).toEqual([]);
  });
});
