import { describe, expect, it } from "vitest";
import { checkDocumentIntegrity } from "@flock/email-sdk";
import {
  HtmlEmailImportError,
  MAX_HTML_IMPORT_BYTES,
  importHtmlEmail,
} from "./html-email-import";

describe("importHtmlEmail", () => {
  it("sanitizes active content and maps a static table email to an editable document", () => {
    const result = importHtmlEmail({
      html: `<!doctype html><html><head><style>body{background:url(javascript:bad)}</style></head><body>
        <table><tr><td><h1>Launch day</h1><p><strong>Welcome</strong> to the update.</p>
          <a href="https://example.com" style="background-color:#111;color:#fff">Read more</a>
          <img src="https://cdn.example.com/hero.png" alt="Launch illustration" width="640">
          <script>alert('xss')</script><img src="javascript:bad" alt="bad">
        </td></tr></table></body></html>`,
    });

    expect(result.document.root.childrenIds).toHaveLength(1);
    const blockTypes = Object.values(result.document).map((block) => block.type);
    expect(blockTypes).toEqual(expect.arrayContaining(["section", "row", "column", "text", "button", "image"]));
    expect(checkDocumentIntegrity(result.document).isValid).toBe(true);
    expect(result.sanitizedHtml).not.toMatch(/script|javascript:|<style/i);
    expect(result.sanitizedHtml).toContain("https://cdn.example.com/hero.png");
    expect(result.report.unsupportedFeatures).toContain("style");
    expect(result.report.warnings.some((warning) => warning.code === "active-content-removed")).toBe(true);
    expect(
      result.report.warnings.filter(
        (warning) => warning.detail === "<script> was removed from the import.",
      ),
    ).toHaveLength(1);
    expect(result.report.warnings.some((warning) => warning.code === "unsafe-url-removed")).toBe(true);
  });

  it("drops tracking pixels while retaining normal remote images", () => {
    const result = importHtmlEmail({
      html: `<body><p>Hi</p><img src="https://example.com/open.gif" width="1" height="1"><img src="https://example.com/hero.jpg" width="600" height="300"></body>`,
    });

    const images = Object.values(result.document).filter((block) => block.type === "image");
    expect(images).toHaveLength(1);
    expect((images[0] as { properties: { src: string } }).properties.src).toBe("https://example.com/hero.jpg");
    expect(result.report.warnings.some((warning) => warning.code === "tracking-pixel-removed")).toBe(true);
  });

  it("preserves safe background images and straightforward background colors on layout blocks", () => {
    const result = importHtmlEmail({
      html: `<body><table style="background-image:url('https://cdn.example.com/section.jpg');background-size:cover;background-position:center;background-repeat:no-repeat;background-color:#f8f5ef">
        <tr style="background:url(https://cdn.example.com/row.jpg);background-color:#0b6b4f"><td background="https://cdn.example.com/column.jpg" bgcolor="#ffffff" style="background-repeat:repeat-x"><p>Seasonal offer</p></td></tr>
      </table></body>`,
    });

    const section = Object.values(result.document).find((block) => block.type === "section") as {
      properties: Record<string, unknown>;
    };
    const row = Object.values(result.document).find((block) => block.type === "row") as {
      properties: Record<string, unknown>;
    };
    const column = Object.values(result.document).find((block) => block.type === "column") as {
      properties: Record<string, unknown>;
    };

    expect(section.properties).toMatchObject({
      backgroundImageUrl: "https://cdn.example.com/section.jpg",
      backgroundSize: "cover",
      backgroundPosition: "center",
      backgroundRepeat: "no-repeat",
      innerBackgroundColor: "#f8f5ef",
    });
    expect(row.properties).toMatchObject({
      backgroundImageUrl: "https://cdn.example.com/row.jpg",
      backgroundColor: "#0b6b4f",
    });
    expect(column.properties).toMatchObject({
      backgroundImageUrl: "https://cdn.example.com/column.jpg",
      backgroundColor: "#ffffff",
      backgroundRepeat: "repeat-x",
    });
  });

  it("recovers a background-bearing cell and linked image inside email wrapper tables", () => {
    const result = importHtmlEmail({
      html: `<body><div role="article"><table><tbody><tr><td><table><tbody><tr><td style="background-image:url('https://cdn.example.com/hero.jpg');background-size:cover;background-position:center top;background-repeat:no-repeat;background-color:#221100"><table><tbody><tr><td><a href="https://example.com"><img src="https://cdn.example.com/logo.png" width="106" height="106" alt="Logo"></a><p>Hero copy</p></td></tr></tbody></table></td></tr></tbody></table></td></tr></tbody></table></div></body>`,
    });

    const blocks = Object.values(result.document);
    expect(blocks.some((block) =>
      ["section", "row", "column"].includes(block.type) &&
      "backgroundImageUrl" in block.properties &&
      block.properties.backgroundImageUrl === "https://cdn.example.com/hero.jpg" &&
      block.properties.backgroundPosition === "top center"
    )).toBe(true);
    expect(blocks.some((block) =>
      block.type === "image" &&
      block.properties.src === "https://cdn.example.com/logo.png" &&
      block.properties.href === "https://example.com/"
    )).toBe(true);

    const backgroundColumn = blocks.find((block) =>
      block.type === "column" &&
      "backgroundImageUrl" in block.properties &&
      block.properties.backgroundImageUrl === "https://cdn.example.com/hero.jpg"
    ) as { childrenIds: string[] } | undefined;
    expect(backgroundColumn).toBeDefined();
    expect(backgroundColumn?.childrenIds.some((childId) =>
      result.document[childId]?.type === "image"
    )).toBe(true);
    expect(backgroundColumn?.childrenIds.some((childId) =>
      result.document[childId]?.type === "text"
    )).toBe(true);
  });

  it("rejects unsafe, malformed, merged, gradient, and multilayer backgrounds with warnings", () => {
    const result = importHtmlEmail({
      html: `<body><table style="background-image:url(javascript:bad),url(https://cdn.example.com/second.jpg)"><tr><td style="background-image:linear-gradient(red,blue)"><p>Safe copy</p></td></tr></table>
        <div style="background-image:url({{hero_url}})">More copy</div><div background="file:///tmp/hero.jpg">Other copy</div></body>`,
      baseUrl: "https://example.com/newsletter",
    });

    const layoutBlocks = Object.values(result.document).filter((block) =>
      block.type === "section" || block.type === "row" || block.type === "column",
    );
    expect(layoutBlocks.some((block) => "backgroundImageUrl" in block.properties)).toBe(false);
    expect(result.report.warnings.some((warning) => warning.code === "unsafe-url-removed")).toBe(true);
    expect(result.report.warnings.some((warning) => warning.code === "unsupported-feature")).toBe(true);
  });

  it("turns a linked image into one image block and keeps the image when the href is unsafe", () => {
    const result = importHtmlEmail({
      html: `<body><a href="https://example.com/product"><img src="https://cdn.example.com/product.png" width="640" height="320" alt="Product"></a>
        <a href="javascript:bad"><img src="https://cdn.example.com/safe.png" width="300" height="150" alt="Safe"></a></body>`,
    });

    const images = Object.values(result.document).filter((block) => block.type === "image") as Array<{
      properties: Record<string, unknown>;
    }>;
    expect(images).toHaveLength(2);
    expect(images[0].properties).toMatchObject({
      src: "https://cdn.example.com/product.png",
      href: "https://example.com/product",
      width: 640,
      alt: "Product",
    });
    expect(images[1].properties).toMatchObject({
      src: "https://cdn.example.com/safe.png",
      width: 300,
      alt: "Safe",
    });
    expect(images[1].properties.href).toBeUndefined();
    expect(result.report.warnings.some((warning) => warning.code === "unsafe-url-removed")).toBe(true);
  });

  it("keeps relative URLs out of the editable document unless a source URL is provided", () => {
    const withoutBase = importHtmlEmail({ html: `<body><img src="/hero.png"><a href="/read">Read</a></body>` });
    expect(Object.values(withoutBase.document).some((block) => block.type === "image" || block.type === "link")).toBe(false);
    expect(withoutBase.report.warnings.some((warning) => warning.code === "relative-url-removed")).toBe(true);

    const withBase = importHtmlEmail({
      html: `<body><img src="/hero.png" alt="Hero"><a href="/read">Read</a></body>`,
      baseUrl: "https://example.com/newsletter",
    });
    expect(Object.values(withBase.document).some((block) => block.type === "image")).toBe(true);
    expect(Object.values(withBase.document).some((block) => block.type === "link")).toBe(true);
  });

  it("rejects empty and oversized input before parsing", () => {
    expect(() => importHtmlEmail({ html: "   " })).toThrowError(new HtmlEmailImportError("empty", "Paste an HTML email before importing it."));
    expect(() => importHtmlEmail({ html: "x".repeat(MAX_HTML_IMPORT_BYTES + 1) })).toThrowError(
      new HtmlEmailImportError("too-large", "That HTML file is larger than 512 KB."),
    );
  });

  it("applies a bounded stylesheet cascade with id, class, element, and inline precedence", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>
        p { color: #111111; font-family: Arial, sans-serif; font-size: 14px; padding: 4px; }
        .copy { color: #222222; font-size: 16px; }
        #hero-copy { color: #333333; font-size: 18px; }
        h1 { font-weight: 700; text-align: center; }
      </style></head><body><table><tr><td><p id="hero-copy" class="copy" style="font-size:20px">Hero copy</p><h1>Launch</h1></td></tr></table></body></html>`,
    });

    const textBlocks = Object.values(result.document).filter((block) => block.type === "text") as Array<{
      properties: { text: { content: Array<{ content?: Array<{ marks?: Array<{ type: string; attrs?: Record<string, string> }> }> }> }; textAlign?: string; paddingTop?: number; };
    }>;
    const hero = textBlocks.find((block) => JSON.stringify(block.properties.text).includes("Hero copy"));
    expect(hero?.properties.text.content[0]?.content?.[0]?.marks).toEqual([
      { type: "textStyle", attrs: { color: "#333333", fontFamily: "Arial, sans-serif", fontSize: "20px" } },
    ]);
    expect(hero?.properties.paddingTop).toBe(4);
    expect(textBlocks.some((block) => block.properties.textAlign === "center")).toBe(true);
  });

  it("rejects unsafe and unsupported stylesheet constructs while keeping inline content", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>
        .safe { color: #123456; }
        .safe:hover { color: expression(alert(1)); }
        [data-x="y"] { color: red; }
        .bad { background-image: url(javascript:alert(1)); }
        @import url(https://evil.example/style.css);
        .line { line-height: 1.5; text-transform: uppercase; margin: 10px; }
      </style></head><body><p class="safe line">Safe content</p></body></html>`,
    });

    const textBlock = Object.values(result.document).find((block) => block.type === "text") as {
      properties: { text: { content: Array<{ content?: Array<{ marks?: Array<{ type: string; attrs?: Record<string, string> }> }> }> }; };
    };
    expect(JSON.stringify(textBlock.properties.text)).toContain("#123456");
    expect(JSON.stringify(textBlock.properties.text)).not.toContain("expression");
    expect(result.report.unsupportedFeatures).toContain("stylesheet");
    expect(result.report.warnings.some((warning) => warning.code === "unsupported-feature")).toBe(true);
  });

  it("does not leak nested at-rule declarations into the global cascade", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>
        p { color: #123456; }
        @media screen and (max-width: 600px) { p { color: #ff0000; } }
        @supports (display: grid) { p { color: #00ff00; } }
        @font-face { font-family: Evil; src: url(https://evil.example/font.woff2); }
      </style></head><body><p>Stable copy</p></body></html>`,
    });

    const textBlock = Object.values(result.document).find((block) => block.type === "text") as {
      properties: { text: unknown };
    };
    expect(JSON.stringify(textBlock.properties.text)).toContain("#123456");
    expect(JSON.stringify(textBlock.properties.text)).not.toContain("#ff0000");
    expect(JSON.stringify(textBlock.properties.text)).not.toContain("#00ff00");
    expect(result.report.unsupportedFeatures).toContain("stylesheet");
  });

  it("keeps a safe rule after a semicolon at-rule", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>@import url("https://example.com/type.css"); .copy { color: #123456; }</style></head><body><p class="copy">Stable copy</p></body></html>`,
    });

    const textBlock = Object.values(result.document).find((block) => block.type === "text") as {
      properties: { text: unknown };
    };
    expect(JSON.stringify(textBlock.properties.text)).toContain("#123456");
    expect(result.report.unsupportedFeatures).toContain("stylesheet");
  });

  it("omits a decimal font size that the editable text schema cannot represent", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>.copy { color: #123456; font-size: 13.5px; }</style></head><body><p class="copy">Stable copy</p></body></html>`,
    });

    expect(JSON.stringify(result.document)).toContain("#123456");
    expect(JSON.stringify(result.document)).not.toContain("13.5px");
    expect(
      result.report.warnings.some(
        (warning) =>
          warning.code === "unsupported-feature" && warning.detail.includes("font-size"),
      ),
    ).toBe(true);
  });

  it("preserves direct table-cell copy as editable rich text", () => {
    const result = importHtmlEmail({
      html: `<table><tr><td class="headline" style="color:#123456;font-size:32px;text-align:center">Build your desk setup</td></tr></table>`,
    });

    const textBlock = Object.values(result.document).find((block) => block.type === "text") as {
      properties: { text: unknown; textAlign?: string };
    };
    expect(JSON.stringify(textBlock.properties.text)).toContain("Build your desk setup");
    expect(JSON.stringify(textBlock.properties.text)).toContain("32px");
    expect(textBlock.properties.textAlign).toBe("center");
  });

  it("maps anchor padding to button internals and preserves standalone link typography", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>
        .cta { padding: 8px 20px; background-color: #111111; color: #ffffff; }
        .footer-link { color: #123456; font-family: Georgia, serif; font-size: 13px; text-align: center; }
      </style></head><body><a class="cta" href="https://example.com/buy">Buy now</a><a class="footer-link" href="https://example.com/legal">Legal</a></body></html>`,
    });

    const button = Object.values(result.document).find((block) => block.type === "button") as {
      properties: Record<string, unknown>;
    };
    const link = Object.values(result.document).find((block) => block.type === "link") as {
      properties: Record<string, unknown>;
    };
    expect(button.properties).toMatchObject({ verticalPadding: 8, horizontalPadding: 20 });
    expect(button.properties.paddingTop).toBeUndefined();
    expect(link.properties).toMatchObject({
      textColor: "#123456",
      fontFamily: "Georgia, serif",
      fontSize: 13,
      align: "center",
    });
  });

  it("reports non-representable line height, transform, and margin instead of accepting them", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>.copy { line-height: 1.5; text-transform: uppercase; margin: 12px; }</style></head><body><p class="copy">Copy</p></body></html>`,
    });

    expect(result.report.warnings.filter((warning) => warning.code === "unsupported-feature")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ detail: expect.stringContaining("line-height") }),
        expect.objectContaining({ detail: expect.stringContaining("text-transform") }),
        expect.objectContaining({ detail: expect.stringContaining("margin") }),
      ]),
    );
  });
  it("leaves out preheader text and mobile-only copies hidden with display:none", () => {
    const result = importHtmlEmail({
      html: `<html><body><div style="display:none !important;font-size:1px">Hidden preheader</div><table><tr><td><p>Desktop header</p></td></tr></table><table><tr><td><div class="es-desk-hidden" style="float:left; display: none;max-height:0"><p>Mobile header copy</p></div></td></tr></table></body></html>`,
    });
    const text = JSON.stringify(result.document);
    expect(text).toContain("Desktop header");
    expect(text).not.toContain("Hidden preheader");
    expect(text).not.toContain("Mobile header copy");
  });

  it("keeps the dark band behind light copy in a table nested in a dark cell", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600" bgcolor="#ffffff"><tr><td bgcolor="#163300" style="background-color:#163300"><table width="100%"><tr><td><table width="100%"><tr><td><p style="color:#e8ebe6">Light copy on the band</p></td></tr></table></td></tr></table></td></tr></table></body></html>`,
    });
    const text = Object.values(result.document).find((block) => JSON.stringify(block.properties).includes("Light copy")) as { parentId: string };
    let id: string | null = text.parentId;
    const colors: unknown[] = [];
    while (id !== null && id !== "root") {
      const block = result.document[id] as { parentId: string | null; properties: Record<string, unknown> };
      colors.push(block.properties.backgroundColor ?? block.properties.innerBackgroundColor);
      id = block.parentId;
    }
    expect(colors).toContain("#163300");
  });

  it("keeps a table placed straight inside another table, as browsers do", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600" bgcolor="transparent"> <table width="100%"><tbody><tr><td><p>Footer links</p></td></tr></tbody></table></table></body></html>`,
    });
    expect(JSON.stringify(result.document)).toContain("Footer links");
  });

  it("imports a filled table inset in a band as a card column on the band", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600" bgcolor="#b5f1f9"><tr><td style="padding:12px 24px"><table width="100%" bgcolor="#ffffff" style="border-radius:8px;border:2px solid #027e6f"><tr><td style="padding:16px"><p>Grammarly Pro</p></td></tr></table></td></tr></table></body></html>`,
    });
    const text = Object.values(result.document).find((block) => JSON.stringify(block.properties).includes("Grammarly Pro")) as { parentId: string };
    const column = result.document[text.parentId] as { type: string; parentId: string; properties: Record<string, unknown> };
    const row = result.document[column.parentId] as { parentId: string };
    const section = result.document[row.parentId] as { properties: Record<string, unknown> };
    expect(column.type).toBe("column");
    expect(column.properties).toMatchObject({ backgroundColor: "#ffffff", borderRadius: 8, borderSize: 2, borderColor: "#027e6f" });
    expect(String(section.properties.innerBackgroundColor).toLowerCase()).toBe("#b5f1f9");
    expect(section.properties).toMatchObject({ paddingLeft: 24, paddingRight: 24 });
  });

  it("carries a wrapper table's inset through to the tables it holds", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600" bgcolor="#ffffff"><tr><td style="padding-top:40px;padding-left:40px;padding-right:40px;padding-bottom:10px"><table width="100%"><tr><td><table width="100%"><tr><td><h2>Integrate your apps</h2></td></tr></table></td></tr></table></td></tr></table></body></html>`,
    });
    const sections = (result.document.root as { childrenIds: string[] }).childrenIds.map((id) => result.document[id] as { properties: Record<string, unknown> });
    const holder = sections.find((section) => JSON.stringify(result.document).includes("Integrate") && (section.properties.paddingTop as number) >= 40);
    expect(holder?.properties).toMatchObject({ paddingTop: 40, paddingLeft: 40, paddingRight: 40 });
  });

  it("marks a block-styled builder button full width", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center"><span class="es-button-border" style="background:#9fe870;display:block;border-radius:30px"><a href="#" class="es-button" style="display:block;background:#9fe870;color:#163300;padding:15px 5px">Link up your business</a></span></td></tr><tr><td><a href="#" class="es-button" style="display:inline-block;background:#9fe870">Short</a></td></tr></table></body></html>`,
    });
    const buttons = Object.values(result.document).filter((block) => block.type === "button") as { properties: { label: string; isFullWidth?: boolean } }[];
    expect(buttons.map((button) => [button.properties.label, button.properties.isFullWidth === true])).toEqual([
      ["Link up your business", true],
      ["Short", false],
    ]);
  });

  it("keeps the inset of a padded cell around a nested table", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600" bgcolor="#b5f1f9"><tr><td style="padding:12px 24px"><table><tr><td><p>Inset by its cell</p></td></tr></table></td></tr></table></body></html>`,
    });
    const text = Object.values(result.document).find((block) => JSON.stringify(block.properties).includes("Inset by")) as { parentId: string };
    let id: string | null = text.parentId;
    let section: { properties: Record<string, unknown> } | undefined;
    while (id !== null && id !== "root") {
      const block = result.document[id] as { type: string; parentId: string | null; properties: Record<string, unknown> };
      if (block.type === "section") section = block;
      id = block.parentId;
    }
    expect(section?.properties).toMatchObject({ paddingLeft: 24, paddingRight: 24, paddingTop: 12, paddingBottom: 12 });
  });

  it("keeps the side gutters of a table set narrower by a percentage", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><table width="92%" align="center"><tr><td><p>Inset copy</p></td></tr></table></td></tr></table></body></html>`,
    });
    const sections = (result.document.root as { childrenIds: string[] }).childrenIds.map(
      (id) => result.document[id] as { properties: { paddingLeft?: number; paddingRight?: number } },
    );
    expect(sections.some((section) => section.properties.paddingLeft === 24 && section.properties.paddingRight === 24)).toBe(true);
  });

  it("keeps a rounded card's nested content inside the card", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600" bgcolor="#ffffff"><tr><td style="padding:0 40px"><table width="100%" bgcolor="#e8ebe6" style="border-radius:15px"><tr><td style="padding:20px"><table width="100%"><tr><td><img src="https://example.com/xero.png" width="40" alt="Xero"></td></tr></table><table width="100%"><tr><td><h3>How do I connect?</h3></td></tr></table><p>It is quick.</p></td></tr></table></td></tr></table></body></html>`,
    });
    const cards = Object.values(result.document).filter(
      (block) => block.type === "column" && (block.properties as { borderRadius?: number }).borderRadius === 15,
    ) as { childrenIds: string[] }[];
    expect(cards).toHaveLength(1);
    expect(cards[0]!.childrenIds.map((id) => result.document[id]!.type)).toEqual(["image", "text", "text"]);
  });

  it("reads a padding shorthand that starts with a bare zero", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td style="padding:0 30px 35px"><p>Copy</p></td></tr></table></body></html>`,
    });
    const column = Object.values(result.document).find((block) => block.type === "column") as { properties: Record<string, unknown> };
    expect(column.properties).toMatchObject({ paddingTop: 0, paddingRight: 30, paddingBottom: 35, paddingLeft: 30 });
  });

  it("drops side padding that only centers the email in a wider page", () => {
    const result = importHtmlEmail({
      html: `<html><body><div style="max-width:700px"><table width="100%" bgcolor="#f5f5f5"><tr><td style="padding:10px 50px"><table width="100%" bgcolor="#d5fae2"><tr><td><h1>HERE'S 50% OFF</h1></td></tr></table></td></tr></table></div></body></html>`,
    });
    const sections = (result.document.root as { childrenIds: string[] }).childrenIds.map((id) => result.document[id] as { properties: Record<string, unknown> });
    expect(sections.every((section) => (section.properties.paddingLeft ?? 0) === 0 && (section.properties.paddingRight ?? 0) === 0)).toBe(true);
  });

  it("merges a card drawn as stacked one-cell rows into one card", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600" bgcolor="#ffffff"><tr><td style="padding:0 40px"><table width="100%" bgcolor="#ECEFEB" style="border-radius:15px"><tr><td align="center" style="padding-top:35px"><img src="https://example.com/xero.png" width="50" alt="Xero"></td></tr><tr><td style="padding:15px 30px 10px"><h2>How do I connect?</h2></td></tr><tr><td style="padding:0 30px 35px"><p>It is quick.</p></td></tr></table></td></tr></table></body></html>`,
    });
    const cards = Object.values(result.document).filter(
      (block) => block.type === "column" && (block.properties as { borderRadius?: number }).borderRadius === 15,
    ) as { childrenIds: string[]; properties: Record<string, unknown> }[];
    expect(cards).toHaveLength(1);
    expect(cards[0]!.childrenIds.map((id) => result.document[id]!.type)).toEqual(["spacer", "image", "spacer", "text", "spacer", "text", "spacer"]);
    expect(cards[0]!.properties).toMatchObject({ paddingLeft: 30, paddingRight: 30 });
  });

  it("keeps an icon beside the title, badge and price laid out in a row nested in its neighbour", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td width="45"><img src="https://example.com/fathom.png" width="45" alt="Fathom"></td><td><table width="100%"><tbody><tr><td><p>Fathom</p></td><td width="48"><img src="https://example.com/free.png" width="40" alt="Free"></td><td width="36"><p>$180</p></td></tr></tbody></table></td></tr></table></body></html>`,
    });
    const rows = Object.values(result.document).filter((block) => block.type === "row") as { childrenIds: string[] }[];
    const row = rows.find((candidate) => candidate.childrenIds.length === 4);
    expect(row).toBeDefined();
    expect((result.document.root as { childrenIds: string[] }).childrenIds).toHaveLength(1);
    const widths = row!.childrenIds.map((id) => (result.document[id] as { properties: { widthPercent: number } }).properties.widthPercent);
    expect(widths[1]).toBeGreaterThan(70);
    expect(widths[0]).toBeLessThan(10);
  });

  it("keeps inline-block builder columns side by side and drops empty gutters", () => {
    const column = (text: string) =>
      `<div class="dys-column-per-32" style="display:inline-block;width:100%"><table><tr><td><p>${text}</p></td></tr></table></div>`;
    const gutter = `<div class="dys-column-per-2" style="display:inline-block;width:100%"><table bgcolor="#ffffff"><!-- spacer --></table></div>`;
    const result = importHtmlEmail({
      html: `<html><body><table width="600" bgcolor="#004038"><tr><td style="font-size:0">${column("Upgrade")}<!--[if mso]></td><td><![endif]-->${gutter}${column("Email gifts")}${gutter}${column("Activate")}</td></tr></table></body></html>`,
    });
    const rows = Object.values(result.document).filter((block) => block.type === "row") as { childrenIds: string[] }[];
    const threeUp = rows.find((row) => row.childrenIds.length === 3);
    expect(threeUp).toBeDefined();
    const texts = threeUp!.childrenIds.map((id) => JSON.stringify(result.document[id]) + JSON.stringify((result.document[id] as { childrenIds: string[] }).childrenIds.map((child) => result.document[child])));
    expect(texts[0]).toContain("Upgrade");
    expect(texts[2]).toContain("Activate");
  });

  it("keeps floated left and right tables side by side, like a footer's links and address", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600" bgcolor="#163300"><tr><td style="padding:10px 40px"><table class="es-left" align="left" style="float:left"><tr><td style="width:200px"><p><a href="https://example.com/help">Help Centre</a></p></td></tr></table><table class="es-right" align="right" style="float:right"><tr><td style="width:280px"><p>Wise registered office</p></td></tr></table></td></tr></table></body></html>`,
    });
    const rows = Object.values(result.document).filter((block) => block.type === "row") as { childrenIds: string[] }[];
    const pair = rows.find((row) => row.childrenIds.length === 2);
    expect(pair).toBeDefined();
    const widths = pair!.childrenIds.map((id) => Math.round((result.document[id] as { properties: { widthPercent: number } }).properties.widthPercent));
    expect(widths).toEqual([42, 58]);
  });

  it("turns an empty cell drawn with a border edge into a divider of that color", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><p>Above</p></td></tr><tr><td style="padding:20px 0;font-size:0"><table width="100%"><tr><td style="border-bottom:1px solid #e8ebe6;background:none;height:1px;width:100%"></td></tr></table></td></tr><tr><td><p>Below</p></td></tr></table></body></html>`,
    });
    const dividers = Object.values(result.document).filter((block) => block.type === "divider") as { properties: Record<string, unknown> }[];
    expect(dividers.map((divider) => [divider.properties.color, divider.properties.thickness])).toEqual([["#e8ebe6", 1]]);
  });

  it("keeps a table's own copy in reading order around the tables nested in it", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600" bgcolor="#163300"><tr><td><p>Social icons above</p></td></tr><tr><td><table width="100%"><tr><td><p>Nested middle</p></td></tr></table></td></tr><tr><td><p>Manage your money below</p></td></tr></table></body></html>`,
    });
    const json = JSON.stringify(
      (result.document.root as { childrenIds: string[] }).childrenIds.map(function collect(id: string): unknown {
        const block = result.document[id] as { childrenIds: string[]; properties: unknown };
        return [block.properties, block.childrenIds.map(collect)];
      }),
    );
    const positions = ["Social icons above", "Nested middle", "Manage your money below"].map((text) => json.indexOf(text));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((left, right) => left - right)).toEqual(positions);
  });

  it("drops a button cell's fill written in the other hex form", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600" bgcolor="#004038"><tr><td align="center"><table><tr><td align="center" bgcolor="#FFFFFF" style="background:#fff"><a class="dys-button-a" href="#" style="background:#fff;color:#000;display:inline-block;padding:16px 32px">Claim my offer</a></td></tr></table></td></tr></table></body></html>`,
    });
    const columns = Object.values(result.document).filter((block) => block.type === "column") as { properties: Record<string, unknown> }[];
    expect(columns.some((column) => String(column.properties.backgroundColor ?? "").toLowerCase().startsWith("#fff"))).toBe(false);
  });

  it("keeps a rule drawn inside a textured cell", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td bgcolor="#163300" style="background-image:url(https://example.com/texture.png)"><p>Download the app.</p><table width="100%"><tr><td style="border-bottom:1px solid #e8ebe6;height:1px"></td></tr></table><p>Help Centre</p></td></tr></table></body></html>`,
    });
    expect(Object.values(result.document).filter((block) => block.type === "divider")).toHaveLength(1);
  });

  it("keeps two badges side by side when one sits next to an empty gutter cell", () => {
    const badge = (src: string) => `<a href="https://example.com/app"><img src="${src}" width="135" height="40" alt="badge"></a>`;
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><table style="width:560px"><tr><td valign="top"><table align="left" style="float:left"><tr><td style="width:274px"><table width="100%"><tr><td align="right">${badge("https://example.com/play.png")}</td></tr></table></td><td style="width:10px"></td></tr></table></td><td valign="top"><table align="right" style="float:right"><tr><td style="width:276px"><table width="100%"><tr><td align="left">${badge("https://example.com/store.png")}</td></tr></table></td></tr></table></td></tr></table></td></tr></table></body></html>`,
    });
    const images = Object.values(result.document).filter((block) => block.type === "image") as { parentId: string }[];
    const rowOf = (columnId: string) => (result.document[columnId] as { parentId: string }).parentId;
    expect(images).toHaveLength(2);
    expect(rowOf(images[0]!.parentId)).toBe(rowOf(images[1]!.parentId));
    expect(images.map((image) => (image as unknown as { properties: { align?: string } }).properties.align)).toEqual(["right", "left"]);
  });

  it("keeps the brand web fonts the email's stacks name and reports the ones it cannot load", () => {
    const result = importHtmlEmail({
      html: `<html><head><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500&display=swap" rel="stylesheet"><link href="https://fonts.googleapis.com/css?family=Open+Sans:400,700" rel="stylesheet"><style>@font-face { font-family: 'Grotesk'; src: url('https://cdn.example.com/fonts/grotesk-bold.woff2') format('woff2'); font-weight: 700; }</style></head><body><table width="600"><tr><td><p style="font-family:Inter, Helvetica, Arial, sans-serif">Body</p><h1 style="font-family:'Grotesk', Arial, sans-serif">Heading</h1><p style="font-family:averta, helvetica, arial, sans-serif">Proprietary</p><p style="font-family:inherit!important">Inherited</p></td></tr></table></body></html>`,
    });
    const webFonts = (result.document.root as { properties: { webFonts?: unknown } }).properties.webFonts;
    expect(webFonts).toEqual([
      { family: "Grotesk", url: "https://cdn.example.com/fonts/grotesk-bold.woff2", weight: "700" },
      { family: "Inter", url: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500&display=swap" },
    ]);
    const detail = result.report.warnings.find((warning) => warning.code === "web-font-unavailable")?.detail;
    expect(detail).toContain("averta");
    expect(detail).not.toContain("inherit");
  });

  it("keeps a was-price struck through with CSS", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><div style="color:#73716D;text-decoration:line-through;">$180</div><p>Now <span style="text-decoration: line-through">$30</span> free</p></td></tr></table></body></html>`,
    });
    const json = JSON.stringify(result.document);
    expect(json.match(/"type":"strike"/g)).toHaveLength(2);
  });

  it("keeps side-by-side cells centered against each other", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td valign="middle"><p>Monthly</p></td><td style="vertical-align:middle"><p>$15.00 USD</p><p>per month</p></td><td><p>Select</p></td></tr></table></body></html>`,
    });
    const row = Object.values(result.document).find((block) => block.type === "row" && block.childrenIds.length === 3)!;
    expect(row.childrenIds.map((id) => (result.document[id]!.properties as { verticalAlign?: string }).verticalAlign)).toEqual(["middle", "middle", undefined]);
  });

  it("draws a card whose content sits side by side on its row", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600" bgcolor="#ffffff"><tr><td style="padding:0 24px"><table width="100%" bgcolor="#f4f4f4" style="border:1px solid #a8a8a8;border-radius:8px"><tr><td style="padding:20px"><p>Quarterly</p></td><td align="right"><p>$10.00 USD</p></td><td align="right"><a href="https://example.com/q" style="background:#027e6f;color:#ffffff;padding:12px 20px;display:inline-block">Select</a></td></tr></table></td></tr></table></body></html>`,
    });
    const rows = Object.values(result.document).filter((block) => block.type === "row" && block.childrenIds.length === 3);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.properties).toMatchObject({ borderRadius: 8, borderSize: 1, borderColor: "#a8a8a8", backgroundColor: "#f4f4f4" });
    const columns = rows[0]!.childrenIds.map((id) => result.document[id]!.properties as Record<string, unknown>);
    expect(columns.every((column) => column.borderSize === undefined && column.borderRadius === undefined)).toBe(true);
  });

  it("underlines a link drawn with a bottom border instead of text-decoration", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center"><a href="https://example.com/prefs" style="text-decoration:none;border-bottom:1px solid #A8A8A8;color:#545454">Email Preferences</a> and <a href="https://example.com/plain" style="text-decoration:none;color:#545454">Plain</a></td></tr></table></body></html>`,
    });
    const text = Object.values(result.document).find((block) => block.type === "text") as { properties: { text: { content: Array<{ content: unknown }> } } };
    const marksOf = (word: string) => (text.properties.text.content[0]!.content as Array<{ text: string; marks?: Array<{ type: string }> }>).find((node) => node.text.includes(word))?.marks?.map((mark) => mark.type) ?? [];
    expect(marksOf("Email Preferences")).toContain("underline");
    expect(marksOf("Plain")).not.toContain("underline");
  });

  it("keeps the gap above a rule drawn on the edge of a tall empty cell", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><p>Icons</p></td></tr><tr><td height="35" style="font-size:1px;line-height:1px;border-bottom:1px solid #A8A8A8"></td></tr><tr><td><p>Links</p></td></tr></table></body></html>`,
    });
    const divider = Object.values(result.document).find((block) => block.type === "divider") as { properties: Record<string, unknown> };
    expect(divider.properties).toMatchObject({ color: "#a8a8a8", thickness: 1, paddingTop: 34, paddingBottom: 0 });
  });

  it("centers a cell's content in the cell's fixed height", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="left" height="82" valign="middle"><img src="https://example.com/logo.png" width="157" height="34" alt="Logo"></td><td align="right" height="82" valign="middle"><a href="https://example.com" style="font-size:14px;line-height:20px">Redeem your offer</a></td></tr></table></body></html>`,
    });
    const columns = Object.values(result.document).filter((block) => block.type === "column") as Array<{ properties: Record<string, unknown> }>;
    expect(columns.map((column) => [column.properties.paddingTop, column.properties.paddingBottom])).toEqual([[24, 24], [31, 31]]);
  });

  it("keeps a narrow centered fixed-width row to the middle of the email", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center"><table align="center" width="320"><tr><td align="center" width="80"><img src="https://example.com/a.png" width="12" height="20" alt="a"></td><td align="center" width="80"><img src="https://example.com/b.png" width="20" height="20" alt="b"></td><td align="center" width="80"><img src="https://example.com/c.png" width="20" height="20" alt="c"></td><td align="center" width="80"><img src="https://example.com/d.png" width="20" height="20" alt="d"></td></tr></table></td></tr></table></body></html>`,
    });
    const icons = Object.values(result.document).find((block) => block.type === "row" && block.childrenIds.length === 4)!;
    let sectionId: string | null = icons.parentId;
    while (sectionId !== null && result.document[sectionId]!.type !== "section") sectionId = result.document[sectionId]!.parentId;
    const insets = [sectionId, icons.id].map((id) => result.document[id!]!.properties as Record<string, unknown>);
    expect(insets.reduce((sum, properties) => sum + (Number(properties.paddingLeft) || 0), 0)).toBe(140);
  });

  it("does not count a text cell's padding on both its column and its text", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center" style="font-size:14px;padding-left:45px;padding-right:45px">View web version and unsubscribe here.</td></tr></table></body></html>`,
    });
    const column = Object.values(result.document).find((block) => block.type === "column") as { properties: Record<string, unknown> };
    const text = Object.values(result.document).find((block) => block.type === "text") as { properties: Record<string, unknown> };
    expect(column.properties.paddingLeft).toBe(45);
    expect(text.properties.paddingLeft ?? 0).toBe(0);
  });

  it("places a button by its surroundings, not by the fill cell that centers its label", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="left"><table style="border-collapse:separate"><tr><td align="center" bgcolor="#027E6F"><a href="https://example.com/pro" style="background:#027E6F;color:#ffffff;display:inline-block;padding:16px 32px">Get Pro</a></td></tr></table></td></tr></table></body></html>`,
    });
    const button = Object.values(result.document).find((block) => block.type === "button") as { properties: { align?: string } };
    expect(button.properties.align).toBe("left");
  });

  it("turns a fixed-height empty cell into a spacer of that height", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><p>Above</p></td></tr><tr><td height="24" style="font-size:24px;line-height:24px">&nbsp;</td></tr><tr><td><p>Below</p></td></tr></table></body></html>`,
    });
    const spacers = Object.values(result.document).filter((block) => block.type === "spacer");
    expect(spacers.map((block) => (block.properties as { height: number }).height)).toEqual([24]);
    expect(JSON.stringify(result.document)).not.toContain("\u00a0");
  });

  it("centers copy that a surrounding cell centers", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600" align="left"><tr><td align="center"><h2>Centered heading</h2><p>Centered copy</p></td></tr></table><table width="600" align="center"><tr><td><p>Plain copy</p></td></tr></table></body></html>`,
    });
    const aligns = Object.values(result.document)
      .filter((block) => block.type === "text")
      .map((block) => (block.properties as { textAlign?: string }).textAlign);
    expect(aligns).toEqual(["center", "center", undefined]);
  });

  it("keeps an outlined button's border from the link or its wrapper", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><span class="es-button-border" style="border-style:solid;border-color:#9fe870;border-width:1px;display:block"><a href="https://example.com/a" class="es-button" style="background:#163300;color:#9fe870">Learn more</a></span></td></tr></table><table width="600"><tr><td><a href="https://example.com/b" style="background:#ffffff;border:2px solid #027e6f">Outline</a></td></tr></table><table width="600"><tr><td><a href="https://example.com/c" style="background:#027e6f">Solid</a></td></tr></table></body></html>`,
    });
    const borders = Object.values(result.document)
      .filter((block) => block.type === "button")
      .map((block) => {
        const { borderSize, borderColor } = block.properties as { borderSize?: number; borderColor?: string };
        return { borderSize, borderColor };
      });
    expect(borders).toEqual([
      { borderSize: 1, borderColor: "#9fe870" },
      { borderSize: 2, borderColor: "#027e6f" },
      { borderSize: undefined, borderColor: undefined },
    ]);
  });

  it("lets a centering cell win over a left alignment inherited from further out", () => {
    const result = importHtmlEmail({
      html: `<html><body><div style="text-align:left"><table width="600"><tr><td align="center"><table><tr><td align="center" bgcolor="#027E6F"><a href="https://example.com/a" style="background:#027E6F;color:#ffffff">Claim</a></td></tr></table></td></tr></table></div></body></html>`,
    });
    const button = Object.values(result.document).find((block) => block.type === "button") as { properties: { align?: string } };
    expect(button.properties.align).toBe("center");
  });

  it("keeps a button centered or right-aligned by the cells around it", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center"><span><a href="https://example.com/a" style="background-color:#9fe870">Centered</a></span></td></tr></table><table width="600"><tr><td style="text-align:right"><a href="https://example.com/b" style="background-color:#9fe870">Right</a></td></tr></table><table width="600"><tr><td><a href="https://example.com/c" style="background-color:#9fe870">Default</a></td></tr></table></body></html>`,
    });
    const aligns = Object.values(result.document)
      .filter((block) => block.type === "button")
      .map((block) => (block.properties as { align?: string }).align);
    expect(aligns).toEqual(["center", "right", undefined]);
  });

  it("treats a transparent table as showing the band it sits on", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td bgcolor="#f5f5f5"><table width="100%" bgcolor="transparent"><tr><td><p>On grey</p></td></tr></table></td></tr></table><table width="600" style="background-color:transparent"><tr><td><p>On the page</p></td></tr></table></body></html>`,
    });
    const sections = (result.document.root as { childrenIds: string[] }).childrenIds.map(
      (id) => (result.document[id] as { properties: Record<string, unknown> }).properties.innerBackgroundColor,
    );
    expect(sections.filter((color) => color !== undefined).map((color) => String(color).toLowerCase())).toEqual(["#f5f5f5"]);
    expect(sections).not.toContain("transparent");
  });

  it("does not paint a button's cell fill across the whole column", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td bgcolor="#027E6F" style="background:#027E6F;border-radius:6px"><a href="https://example.com/pro" style="background:#027E6F;color:#ffffff;border-radius:6px;padding:16px 32px;display:inline-block">Get Pro</a></td></tr></table><table width="600"><tr><td style="background-color:#004038"><p>On a band</p></td></tr></table></body></html>`,
    });
    const columns = Object.values(result.document).filter((block) => block.type === "column") as Array<{
      properties: Record<string, unknown>;
    }>;
    expect(columns.map((column) => column.properties.backgroundColor)).toEqual([undefined, "#004038"]);
    const button = Object.values(result.document).find((block) => block.type === "button") as { properties: Record<string, unknown> };
    expect(button.properties.backgroundColor).toBe("#027e6f");
  });

  it("keeps a button drawn with the background shorthand and a placeholder link", () => {
    const result = importHtmlEmail({
      html: `<html><body><table><tr><td><a href="#" class="es-button" style="background:#9fe870;color:#163300;border-radius:30px;padding:15px 5px">Link up your business</a></td></tr></table><table><tr><td><a href="#" style="background: #027E6F; color: #ffffff; padding: 16px 32px">Get Pro</a></td></tr></table><p><a href="#">Plain placeholder</a></p><table><tr><td><span class="es-button-border" style="background:#9fe870;border-radius:30px;display:block"><a href="https://example.com/go" class="es-button" style="background:#9fe870;color:#163300">Wrapped</a></span></td></tr></table></body></html>`,
    });
    const buttons = Object.values(result.document).filter((block) => block.type === "button") as Array<{
      properties: Record<string, unknown>;
    }>;
    expect(buttons.map((button) => button.properties)).toEqual([
      expect.objectContaining({ label: "Link up your business", href: "#", backgroundColor: "#9fe870", textColor: "#163300", borderRadius: 30 }),
      expect.objectContaining({ label: "Get Pro", href: "#", backgroundColor: "#027e6f" }),
      expect.objectContaining({ label: "Wrapped", href: "https://example.com/go", backgroundColor: "#9fe870" }),
    ]);
    expect(JSON.stringify(result.document)).toContain("Plain placeholder");
  });

  it("keeps a button's corner radius from the link or the cell drawn around it", () => {
    const result = importHtmlEmail({
      html: `<html><body><table><tr><td style="border-radius:999px;background-color:#222222"><a href="https://example.com/a" style="background-color:#222222;color:#ffffff">Pill</a></td></tr></table><table><tr><td><a href="https://example.com/b" style="background-color:#222222;border-radius:6px">Soft</a></td></tr></table><table><tr><td><a href="https://example.com/c" style="background-color:#222222">Square</a></td></tr></table></body></html>`,
    });
    const radii = Object.values(result.document)
      .filter((block) => block.type === "button")
      .map((block) => (block.properties as { borderRadius?: number }).borderRadius);
    expect(radii).toEqual([999, 6, undefined]);
  });
});

describe("side-by-side cells with layout tables inside", () => {
  it("keeps an icon at the left of its cell beside the copy, as the HTML lays it out", () => {
    const html = `<html><body><table width="600"><tr><td width="96"><img src="https://cdn.test/icon.png" width="72" alt="" style="display:block"></td><td><p>Patterns, not guesses</p></td></tr></table></body></html>`;
    const { document } = importHtmlEmail({ html });
    const image = Object.values(document).find((block) => block.type === "image")!;
    expect(image.properties).toMatchObject({ align: "left" });
  });

  it("does not count a cell's inset twice when a heading sits above a nested table in that cell", () => {
    const html = `<html><body><table width="600"><tr><td style="padding:36px 40px 8px"><p style="margin:0 0 28px">What it checks</p><table width="100%"><tr><td width="96"><img src="https://cdn.test/icon.png" width="72" alt=""></td><td><p>Patterns, not guesses</p></td></tr></table></td></tr></table></body></html>`;
    const { document } = importHtmlEmail({ html });
    const [headingSectionId, listSectionId] = (document.root as { childrenIds: string[] }).childrenIds;
    const headingColumn = document[document[document[headingSectionId!]!.childrenIds[0]!]!.childrenIds[0]!]!;
    const listSection = document[listSectionId!]!;
    const inset = (properties: Record<string, unknown>, side: string) => (typeof properties[side] === "number" ? (properties[side] as number) : 0);
    /*
      Heading's own 28px gap only: neither the cell's bottom inset under
      the heading nor its top inset above the list.
    */
    expect(inset(headingColumn.properties, "paddingBottom") + inset(listSection.properties, "paddingTop")).toBe(0);
    expect(inset(headingColumn.properties, "paddingTop") + inset(document[headingSectionId!]!.properties, "paddingTop")).toBe(36);
    expect(inset(listSection.properties, "paddingBottom")).toBe(8);
    expect(inset(listSection.properties, "paddingLeft")).toBe(40);
  });

  it("keeps a builder's icon row as one row instead of a section per icon", () => {
    const icon = (name: string) =>
      `<td style="width:auto"><table width="100%"><tbody><tr><td><table><tbody><tr><td style="width:60px"><a href="https://x.test/${name}"><img src="https://cdn.test/${name}.png" width="60" alt="${name}"></a></td></tr></tbody></table></td></tr></tbody></table></td>`;
    const html = `<html><body><table width="600"><tr><td><p>Hello there friends</p></td></tr></table><table width="600" style="table-layout:fixed"><tbody><tr>${["instagram", "twitter", "facebook", "tiktok", "youtube"].map(icon).join("")}</tr></tbody></table></body></html>`;
    const { document } = importHtmlEmail({ html });
    const root = document.root as { childrenIds: string[] };
    expect(root.childrenIds).toHaveLength(2);
    const section = document[root.childrenIds[1]!]!;
    const row = document[section.childrenIds[0]!]!;
    expect(row.type).toBe("row");
    expect(row.childrenIds).toHaveLength(5);
    const images = row.childrenIds.map((columnId) => document[document[columnId]!.childrenIds[0]!]!);
    expect(images.map((image) => image.type === "image" && image.properties.alt)).toEqual(["instagram", "twitter", "facebook", "tiktok", "youtube"]);
  });

  it("keeps a cell's own side-by-side layout side by side with its neighbours", () => {
    const inner = `<table><tr><td><p>Left words here</p></td><td><p>Right words here</p></td></tr></table>`;
    const html = `<html><body><table width="600"><tr><td>${inner}</td><td><p>Beside it</p></td></tr></table></body></html>`;
    const { document } = importHtmlEmail({ html });
    const rows = Object.values(document).filter((block) => block.type === "row");
    /*
      The inner pair now joins the outer row, so all three read side by side.
    */
    const threeUp = rows.find((row) => row.childrenIds.length === 3);
    expect(threeUp).toBeDefined();
    const text = threeUp!.childrenIds.map((columnId) => JSON.stringify(document[columnId]!.childrenIds.map((id) => document[id])));
    expect(text.map((column) => ["Left", "Right", "Beside"].findIndex((word) => column.includes(word)))).toEqual([0, 1, 2]);
  });
});
