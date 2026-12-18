import { describe, expect, it } from "vitest";
import { webFontSchema } from "@flock/email-sdk";
import { extractBrandWebFonts } from "./extract-web-fonts";

/*
  Minimal fixtures written for these tests: a page that loads its fonts the
  way a typical marketing site does, and nothing else.
*/
function page({ head, css }: { head: string; css: string }): string {
  return `<!doctype html><html><head>${head}<style>${css}</style></head><body><h1>Hello</h1><p>Body copy</p></body></html>`;
}

const GOOGLE_CSS2 =
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700&family=Inter:wght@400;500&display=swap">';

describe("extractBrandWebFonts", () => {
  it("records a Google Fonts css2 family used as the heading font, narrowed to that family", () => {
    const html = page({ head: GOOGLE_CSS2, css: "body{font-family:Georgia,serif} h1,h2,h3{font-family:'Poppins',sans-serif}" });
    const webFonts = extractBrandWebFonts({ html, baseUrl: "https://acme.test/", cssText: "" });
    expect(webFonts).toEqual([
      { family: "Poppins", url: "https://fonts.googleapis.com/css2?family=Poppins:wght@600;700&display=swap", roles: ["heading"] },
    ]);
    expect(webFontSchema.safeParse({ family: webFonts[0]!.family, url: webFonts[0]!.url }).success).toBe(true);
  });

  it("gives headings the body font when the page sets no heading font of its own", () => {
    const html = page({ head: GOOGLE_CSS2, css: "html,body{font-family:\"Inter\", system-ui, sans-serif}" });
    expect(extractBrandWebFonts({ html, baseUrl: "https://acme.test/", cssText: "" })).toEqual([
      { family: "Inter", url: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500&display=swap", roles: ["heading", "body"] },
    ]);
  });

  it("reads the stylesheet's own CSS and a Bunny Fonts link, keeping the family name the CSS uses", () => {
    const html = page({ head: '<link rel="stylesheet" href="https://fonts.bunny.net/css?family=open-sans:400,700|lora:400">', css: "" });
    expect(
      extractBrandWebFonts({ html, baseUrl: "https://acme.test/", cssText: "body { font-family: 'Open Sans', Arial, sans-serif; }" }),
    ).toEqual([{ family: "Open Sans", url: "https://fonts.bunny.net/css?family=open-sans:400,700&display=swap", roles: ["heading", "body"] }]);
  });

  it("records nothing for an Adobe Typekit font", () => {
    const html = page({
      head: '<link rel="stylesheet" href="https://use.typekit.net/abc1234.css">',
      css: "h1{font-family:'proxima-nova',sans-serif} body{font-family:'proxima-nova',sans-serif}",
    });
    expect(extractBrandWebFonts({ html, baseUrl: "https://acme.test/", cssText: "" })).toEqual([]);
  });

  it("records nothing for a self-hosted font file", () => {
    const html = page({
      head: "",
      css: "@font-face{font-family:'Brand Sans';src:url('/fonts/brand.woff2') format('woff2')} body{font-family:'Brand Sans',sans-serif}",
    });
    expect(extractBrandWebFonts({ html, baseUrl: "https://acme.test/", cssText: "" })).toEqual([]);
  });

  it("records nothing for a hosted family the page never sets as heading or body", () => {
    const html = page({ head: GOOGLE_CSS2, css: "body{font-family:Georgia,serif} .badge{font-family:Poppins}" });
    expect(extractBrandWebFonts({ html, baseUrl: "https://acme.test/", cssText: "" })).toEqual([]);
  });

  it("follows a CSS variable to the family, and takes rendered headings over the stylesheet", () => {
    const html = page({ head: GOOGLE_CSS2, css: ":root{--font-display:'Poppins',sans-serif} body{font-family:Georgia} h2{font-family:var(--font-display)}" });
    expect(extractBrandWebFonts({ html, baseUrl: "https://acme.test/", cssText: "" })[0]?.roles).toEqual(["heading"]);
    expect(
      extractBrandWebFonts({
        html,
        baseUrl: "https://acme.test/",
        cssText: "",
        rendered: { elements: [{ tag: "h1", fontFamily: "Inter, sans-serif" }], fonts: [{ family: "Inter, sans-serif", count: 40 }] },
      }),
    ).toEqual([{ family: "Inter", url: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500&display=swap", roles: ["heading", "body"] }]);
  });
});
