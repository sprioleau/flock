import { describe, expect, it } from "vitest";
import { checkDocumentIntegrity } from "@flock/email-sdk";
import {
  HtmlEmailImportError,
  MAX_HTML_IMPORT_BYTES,
  importHtmlEmail,
} from "./html-email-import";

type ImportedDocument = ReturnType<typeof importHtmlEmail>["document"];

interface ImportedBlock {
  id: string;
  type: string;
  parentId: string | null;
  childrenIds: string[];
  properties: Record<string, unknown>;
}

function blocksOf(document: ImportedDocument): ImportedBlock[] {
  return Object.values(document) as unknown as ImportedBlock[];
}

function blockOf(document: ImportedDocument, id: string): ImportedBlock {
  return document[id] as unknown as ImportedBlock;
}

/*
  The text block whose copy contains the phrase.
*/
function textWith(document: ImportedDocument, phrase: string): ImportedBlock {
  const block = blocksOf(document).find((candidate) => candidate.type === "text" && JSON.stringify(candidate.properties.text).includes(phrase));
  if (block === undefined) throw new Error(`No text block contains "${phrase}"`);
  return block;
}

/*
  The block's ancestors from its parent up to its section.
*/
function ancestorsOf(document: ImportedDocument, id: string): ImportedBlock[] {
  const ancestors: ImportedBlock[] = [];
  let parentId = blockOf(document, id).parentId;
  while (parentId !== null && parentId !== "root") {
    const parent = blockOf(document, parentId);
    ancestors.push(parent);
    parentId = parent.parentId;
  }
  return ancestors;
}

/*
  The leaf blocks under a block, in reading order.
*/
function leavesUnder(document: ImportedDocument, id: string): ImportedBlock[] {
  const block = blockOf(document, id);
  if (!["section", "row", "column"].includes(block.type)) return [block];
  return block.childrenIds.flatMap((childId) => leavesUnder(document, childId));
}

/*
  How many rows sit on the deepest path from a section down.
*/
function rowDepth(document: ImportedDocument, id: string): number {
  const block = blockOf(document, id);
  const deepest = Math.max(0, ...block.childrenIds.map((childId) => rowDepth(document, childId)));
  return block.type === "row" ? deepest + 1 : deepest;
}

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
    expect(blockTypes).toEqual(expect.arrayContaining(["section", "text", "button", "image"]));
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

    const backgroundBlock = blocksOf(result.document).find((block) =>
      ["section", "row", "column"].includes(block.type) &&
      block.properties.backgroundImageUrl === "https://cdn.example.com/hero.jpg" &&
      block.properties.backgroundPosition === "top center"
    );
    expect(backgroundBlock).toBeDefined();
    const leaves = leavesUnder(result.document, backgroundBlock!.id);
    expect(leaves.map((leaf) => leaf.type)).toEqual(["image", "text"]);
    expect(leaves[0]!.properties).toMatchObject({ src: "https://cdn.example.com/logo.png", href: "https://example.com/" });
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
      alt: "Product",
    });
    /*
      Wider than the email's content, so it shows at the content width.
    */
    expect(images[0].properties.width).toBeLessThan(640);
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
    expect(Object.values(withoutBase.document).some((block) => block.type === "image")).toBe(false);
    /*
      The link's words stay, on a "#" placeholder; the relative URL does not.
    */
    expect(JSON.stringify(withoutBase.document)).not.toContain("/read");
    expect(blocksOf(withoutBase.document).find((block) => block.type === "link")?.properties).toMatchObject({ text: "Read", href: "#" });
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

  it("applies stylesheet rules written with descendant and child combinators", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>
        .header h1 { color: #ff8800; }
        h1 { color: #111111; }
        table.callout td > p { color: #00aa55; }
        .missing p { color: #ff0000; }
        .footer > p { color: #0000ff; }
      </style></head><body><table class="header"><tr><td><h1>Coupon</h1></td></tr></table>
      <table class="callout"><tr><td><p>Code ready</p></td></tr></table>
      <table class="footer"><tr><td><p>Footer copy</p></td></tr></table></body></html>`,
    });

    function colorOf(phrase: string): string {
      return JSON.stringify(textWith(result.document, phrase).properties.text);
    }
    expect(colorOf("Coupon")).toContain("#ff8800");
    expect(colorOf("Code ready")).toContain("#00aa55");
    expect(colorOf("Code ready")).not.toContain("#ff0000");
    /*
      .footer > p needs the paragraph to be a direct child of .footer, and here
      a row and a cell sit between them.
    */
    expect(colorOf("Footer copy")).not.toContain("#0000ff");
  });

  it("sizes table cells from widths the stylesheet gives them", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>
        .progress .line { width: 8px; background-color: #cdcdcd; }
        .progress .pad { width: 8px; }
      </style></head><body><table width="600"><tr><td>
        <table class="progress" width="100%"><tr><td class="pad"></td><td class="line"></td><td class="pad"></td><td class="copy">Thanks for your order, it ships soon.</td></tr></table>
      </td></tr></table></body></html>`,
    });

    const copy = textWith(result.document, "Thanks for your order");
    const copyColumn = ancestorsOf(result.document, copy.id).find((block) => block.type === "column")!;
    const row = blockOf(result.document, copyColumn.parentId!);
    const shares = row.childrenIds.map((id) => blockOf(result.document, id).properties.widthPercent as number);
    /*
      The three 8px cells take about 24 of 600px; the copy cell takes the rest.
    */
    expect(copyColumn.properties.widthPercent).toBeGreaterThan(90);
    expect(shares.reduce((sum, share) => sum + share, 0)).toBeCloseTo(100, 0);
  });

  it("keeps the color of a background shorthand whose image cannot be used", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td background="images/bg_1.jpg" style="background:#0a3470 url('images/bg_1.jpg') no-repeat center center / cover;padding:40px 30px"><div style="color:#ffffff;font-size:40px">Winter is Coming</div></td></tr></table></body></html>`,
    });

    const heading = textWith(document, "Winter is Coming");
    const fills = ancestorsOf(document, heading.id).flatMap((block) => [block.properties.backgroundColor, block.properties.innerBackgroundColor]);
    /*
      A relative photo URL cannot be imported, but the browser still draws
      the shorthand's color behind it, so white copy stays readable.
    */
    expect(fills).toContain("#0a3470");
  });

  it("keeps the rule drawn on the edge of a cell that holds content", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td style="padding:12px;border-bottom:1px solid #dddddd"><p>Row one</p></td></tr><tr><td style="padding:12px"><p>Row two</p></td></tr></table></body></html>`,
    });

    const sections = (document.root as unknown as ImportedBlock).childrenIds.map((id) => blockOf(document, id));
    const kinds = sections.map((section) => section.childrenIds.map((id) => blockOf(document, id).type).join(","));
    /*
      The line sits between the two rows, full width.
    */
    expect(kinds).toEqual(["text", "divider", "text"]);
    const divider = blocksOf(document).find((block) => block.type === "divider");
    expect(divider?.properties).toMatchObject({ color: "#dddddd", thickness: 1 });
    expect(sections[1]?.properties.paddingLeft ?? 0).toBe(0);
  });

  it("keeps a rule every cell of a row draws on the same edge", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td style="padding:12px;border-top:2px solid #111111"><p>Total</p></td><td style="padding:12px;border-top:2px solid #111111"><p>$40</p></td></tr></table></body></html>`,
    });

    const sections = (document.root as unknown as ImportedBlock).childrenIds.map((id) => blockOf(document, id));
    expect(blockOf(document, sections[0]!.childrenIds[0]!)).toMatchObject({ type: "divider", properties: { color: "#111111", thickness: 2 } });
    expect(blockOf(document, sections[1]!.childrenIds[0]!).type).toBe("row");
  });

  it("keeps a horizontal rule's own color and thickness", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><p>Above</p><hr style="border:0;border-top:3px solid #e5e5e5"><p>Below</p></td></tr></table></body></html>`,
    });

    const divider = blocksOf(document).find((block) => block.type === "divider");
    expect(divider?.properties).toMatchObject({ color: "#e5e5e5", thickness: 3 });
  });

  it("reads a fill or text color marked !important", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center"><table><tr><td style="border:1px solid #ffffff;background-color:#000000!important"><a href="https://example.com" style="display:inline-block;padding:12px 28px;color:#ffffff!important;background-color:#000000!important;text-decoration:none">DISCOVER</a></td></tr></table></td></tr></table></body></html>`,
    });

    const button = blocksOf(document).find((block) => block.type === "button");
    expect(button?.properties).toMatchObject({ backgroundColor: "#000000", textColor: "#ffffff" });
  });

  it("puts an inline element shown as a block on a line of its own", () => {
    const { document } = importHtmlEmail({
      html: `<html><head><style>.num{display:block;font-size:34px}.name{display:block}</style></head><body><table width="600"><tr><td><div><span class="num">21,000</span><span class="name">Members</span></div><p>One <span style="display:block">two</span> three</p><p>Inline <span>stays</span> here</p></td></tr></table></body></html>`,
    });

    /*
      A stat's label sits under its number, not beside it.
    */
    function pieces(phrase: string): string[] {
      const text = textWith(document, phrase).properties.text as { content: Array<{ content?: Array<{ type: string; text?: string }> }> };
      return text.content.flatMap((paragraph) => paragraph.content ?? []).map((node) => (node.type === "text" ? node.text!.trim() : node.type));
    }
    expect(pieces("21,000")).toEqual(["21,000", "hardBreak", "Members"]);
    expect(pieces("One")).toEqual(["One", "hardBreak", "two", "hardBreak", "three"]);
    expect(pieces("Inline")).not.toContain("hardBreak");
  });

  it("reads a background's size from the background shorthand", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td background="https://example.com/hero.jpg" style="background:#222222 url('https://example.com/hero.jpg') no-repeat center center / cover;height:400px"><h1 style="color:#ffffff">Hero</h1></td></tr></table></body></html>`,
    });

    /*
      Without it the photo is drawn at its own size, zoomed far past the band.
    */
    const painted = blocksOf(document).find((block) => block.properties.backgroundImageUrl === "https://example.com/hero.jpg");
    expect(painted?.properties.backgroundSize).toBe("cover");
  });

  it("makes a button of a link in a filled cell of a table capped only by max-width", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center"><table border="0" cellpadding="0" cellspacing="0" align="center" style="max-width:240px;min-width:120px"><tr><td align="center" style="padding:12px 24px;border-radius:4px" bgcolor="#E9703E"><a style="color:#FFFFFF;font-size:17px" href="https://example.com/get"> Get the template </a></td></tr></table></td></tr></table></body></html>`,
    });

    const button = blocksOf(document).find((block) => block.type === "button");
    expect(button?.properties).toMatchObject({ label: "Get the template", backgroundColor: "#E9703E" });
  });

  it("makes a button of a link wrapped around a filled cell", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center"><a href="https://example.com/get"><table border="0" cellpadding="0" cellspacing="0" align="center"><tr><td align="center" style="padding:12px 24px;border-radius:4px" bgcolor="#E9703E"><a href="https://example.com/get" style="color:#FFFFFF;font-size:17px"> Get the template </a></td></tr></table></a></td></tr></table></body></html>`,
    });

    const button = blocksOf(document).find((block) => block.type === "button");
    expect(button?.properties).toMatchObject({ label: "Get the template", backgroundColor: "#E9703E", textColor: "#FFFFFF" });
  });

  it("keeps a link's own color when the words inside it only inherit", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><a href="https://example.com/1" style="color:#f7931d"><span style="color:inherit">1</span></a></td></tr></table></body></html>`,
    });

    const link = blocksOf(document).find((block) => block.type === "link");
    expect(link?.properties).toMatchObject({ textColor: "#f7931d" });
  });

  it("colors a standalone link by the text inside it", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td style="color:#37302d"><a href="https://example.com/join"><span style="color:#ffffff">Sign up</span></a></td></tr></table></body></html>`,
    });

    const link = blocksOf(document).find((block) => block.type === "link");
    expect(link?.properties).toMatchObject({ text: "Sign up", textColor: "#ffffff" });
  });

  it("reads a link's color from an a:link rule", () => {
    const { document } = importHtmlEmail({
      html: `<html><head><style>.body{color:#505050}.body a:link,.body a:visited{color:#eb4102}</style></head><body><table width="600"><tr><td class="body"><p>Read <a href="https://example.com/a">the guide</a> today</p></td></tr></table></body></html>`,
    });

    expect(JSON.stringify(textWith(document, "Read").properties.text)).toMatch(/"text":"the guide","marks":\[[^\]]*"color":"#eb4102"/);
  });

  it("gives a link with no color of its own the link color, not its paragraph's", () => {
    const { document } = importHtmlEmail({
      html: `<html><head><style>a{text-decoration:none}</style></head><body><table width="600"><tr><td style="color:#37302d"><p>Please <a href="https://example.com/a">contact us</a> or <a href="https://example.com/b" style="color:#3bcdc3">call</a></p></td></tr></table></body></html>`,
    });

    /*
      Browsers draw a link in the link color unless the link sets its own.
    */
    const text = textWith(document, "Please").properties.text as { content: Array<{ content: Array<{ text: string; marks?: Array<{ type: string; attrs?: { color?: string } }> }> }> };
    const runs = text.content.flatMap((paragraph) => paragraph.content);
    const colorOf = (phrase: string) => runs.find((run) => run.text.includes(phrase))?.marks?.find((mark) => mark.type === "textStyle")?.attrs?.color;
    expect(colorOf("Please")).toBe("#37302d");
    expect(colorOf("contact us")).toBeUndefined();
    expect(colorOf("call")).toBe("#3bcdc3");
  });

  it("keeps a round photo round and a rounded photo's corners", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td width="80"><img alt="Ronald" src="https://example.com/person.jpg" width="80" height="80" style="border-radius:50%;width:100%"></td><td><img alt="Dish" src="https://example.com/dish.jpg" width="200" style="border-radius:12px"></td></tr></table></body></html>`,
    });

    const images = blocksOf(document).filter((block) => block.type === "image");
    expect(images.find((image) => image.properties.alt === "Ronald")?.properties).toMatchObject({ shape: "circle" });
    expect(images.find((image) => image.properties.alt === "Dish")?.properties).toMatchObject({ borderRadius: 12 });
  });

  it("keeps an outlined button unfilled", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center" bgcolor="#222222"><a href="https://example.com" style="display:inline-block;padding:8px 16px;border:2px solid #ffffff;color:#ffffff;text-decoration:none">WINTER</a></td></tr></table></body></html>`,
    });

    const button = blocksOf(document).find((block) => block.type === "button");
    /*
      With no fill of its own, a button takes the theme's button color, so
      a border-only call to action came in as a solid block.
    */
    expect(button?.properties).toMatchObject({ backgroundColor: "transparent", borderSize: 2, borderColor: "#ffffff" });
  });

  it("keeps a button label's own size, weight and letter spacing", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center"><table><tr><td bgcolor="#e85a4f" style="border-radius:4px"><a href="https://example.com" style="display:inline-block;padding:10px 24px;color:#ffffff;font-family:Arial,sans-serif;font-size:13px;font-weight:bold;letter-spacing:2px;text-decoration:none">SHOP NOW</a></td></tr></table></td></tr></table></body></html>`,
    });

    const button = blocksOf(document).find((block) => block.type === "button")!;
    /*
      Left out, the label drew at the editor's regular 16px, which made
      every small bold call to action larger and lighter than the source.
    */
    expect(button.properties).toMatchObject({ fontSize: 13, fontWeight: 700, letterSpacing: 2 });
  });

  it("keeps a button drawn by a gradient with its shadow", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center"><a href="https://example.com" style="display:inline-block;padding:12px 28px;color:#ffffff;background-image:linear-gradient(90deg,#ff7a18,#af002d);box-shadow:0 4px 12px rgba(0,0,0,0.25);border-radius:24px;text-decoration:none">Get started</a></td></tr></table></body></html>`,
    });

    const button = blocksOf(document).find((block) => block.type === "button");
    expect(button?.properties.backgroundGradient).toBeDefined();
    expect(button?.properties.shadow).toBeDefined();
  });

  it("keeps a short label whole when its open cell carries wide padding", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>.left { text-align: right; padding-right: 325px; } .right { text-align: left; padding-right: 45px; }</style></head><body><table width="600"><tr><td style="padding:20px"><table width="100%"><tr><td class="left">Not likely</td><td class="right">Very likely</td></tr></table></td></tr></table></body></html>`,
    });

    const label = textWith(result.document, "Not likely");
    const column = ancestorsOf(result.document, label.id).filter((block) => block.type === "column").at(-1)!;
    /*
      An even split leaves the left cell 280px for 325px of padding, which
      stacked the label a letter a line. A browser gives the cell its
      padding plus the label's width first.
    */
    expect(column.properties.widthPercent).toBeGreaterThan(65);
  });

  it("gives an open cell the room a fixed-width neighbor leaves, as browsers do", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td style="padding:20px 20px 0"><h1>Upgrade to a full account!</h1><p>By upgrading you'll be able to enjoy unlimited downloads.</p></td><td style="padding-top:20px"><table width="100%"><tr><td width="220" style="padding-right:20px"><img src="https://cdn.test/phone.png" width="174" height="294" alt="phone"></td></tr></table></td></tr></table></body></html>`,
    });

    const copy = textWith(result.document, "By upgrading");
    const copyColumn = ancestorsOf(result.document, copy.id).filter((block) => block.type === "column").at(-1)!;
    /*
      The right cell's content is 220px wide, so the open left cell takes
      about 380 of 600px rather than half.
    */
    expect(copyColumn.properties.widthPercent).toBeGreaterThan(60);
  });

  it("keeps late rules in a framework-sized stylesheet", () => {
    /*
      Email frameworks ship several hundred selectors (grid classes for every
      column count, utility classes); the brand's own rules come last.
    */
    const frameworkRules = Array.from({ length: 600 }, (_, index) => `.large-${index}, th.large-${index} { padding-left: 8px; }`).join("\n");
    const result = importHtmlEmail({
      html: `<html><head><style>${frameworkRules}
        .masthead h1 { color: #f7931d; }
      </style></head><body><table class="masthead"><tr><td><h1>Shipped</h1></td></tr></table></body></html>`,
    });

    expect(JSON.stringify(textWith(result.document, "Shipped").properties.text)).toContain("#f7931d");
  });

  it("keeps a heading the source sets in a regular weight from turning bold", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>td, h1, h2 { font-weight: 400; } h1 { font-size: 35px; } h2 { font-size: 22px; font-weight: bold; }</style></head><body><table width="600"><tr><td><h1>Your account settings have been updated!</h1><h2>Hi there</h2><h3>Plain heading</h3></td></tr></table></body></html>`,
    });

    const light = textWith(result.document, "Your account settings");
    /*
      Headings always draw bold, so a regular-weight one becomes copy set
      at its own size; headings the source keeps bold stay headings.
    */
    function firstNodeType(block: ImportedBlock): string | undefined {
      return (block.properties.text as { content: Array<{ type: string }> }).content[0]?.type;
    }
    expect(firstNodeType(light)).toBe("paragraph");
    expect(JSON.stringify(light.properties.text)).toContain('"fontSize":"35px"');
    expect(firstNodeType(textWith(result.document, "Hi there"))).toBe("heading");
    expect(firstNodeType(textWith(result.document, "Plain heading"))).toBe("heading");
  });

  it("sets copy with no line height of its own at the browser's normal spacing", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td style="font-size:14px;padding:10px 0">Expected Delivery Date</td></tr><tr><td style="font-size:14px;line-height:20px">Monday, 13th November</td></tr></table></body></html>`,
    });

    /*
      Left unset, the editor's text would take its own 24px lines; the
      source's browser draws "normal", about 1.2 of the font size across email fonts.
    */
    expect(textWith(result.document, "Expected Delivery Date").properties.lineHeight).toBe(1.2);
    expect(textWith(result.document, "Monday, 13th November").properties.lineHeight).toBe(1.43);
  });

  it("reads percentage line heights against the font size where they are declared", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>
        .preheader div { font-size: 10px; line-height: 100%; }
        .body div { font-size: 14px; line-height: 150%; }
        .note { font-size: 16px; line-height: 1.5em; }
      </style></head><body><table><tr><td class="preheader"><div>Teaser copy</div></td></tr>
      <tr><td class="body"><div>Body copy</div></td></tr><tr><td class="note">Em copy</td></tr></table></body></html>`,
    });

    expect(textWith(result.document, "Teaser copy").properties.lineHeight).toBe(1);
    expect(textWith(result.document, "Body copy").properties.lineHeight).toBe(1.5);
    expect(textWith(result.document, "Em copy").properties.lineHeight).toBe(1.5);
  });

  it("lets a cell's own stylesheet text-align win over an ancestor's align attribute", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>td { text-align: left; } .note { text-align: right; }</style></head><body><table width="100%"><tr><td align="center"><center><table width="600"><tr><td align="center"><table width="100%"><tr><td><br><span style="font-size:24px">Thank you for your business!</span><br><br>Please review your invoice below.</td><td class="note"><p>Paid in full</p></td></tr></table></td></tr></table></center></td></tr></table></body></html>`,
    });

    expect(textWith(result.document, "Thank you for your business").properties.textAlign ?? "left").toBe("left");
    expect(textWith(result.document, "Paid in full").properties.textAlign).toBe("right");
  });

  it("ignores padding on a table that collapses its borders, as browsers do", () => {
    function sectionPadding(css: string): unknown {
      const { document } = importHtmlEmail({
        html: `<html><head><style>${css}</style></head><body><table class="wrap"><tr><td><p>Copy</p></td></tr></table></body></html>`,
      });
      return blocksOf(document).find((block) => block.type === "section")?.properties.paddingTop;
    }

    expect(sectionPadding("table { border-collapse: collapse; } table.wrap { padding: 30px; }")).not.toBe(30);
    expect(sectionPadding("table.wrap { padding: 30px; }")).toBe(30);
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

  it("reports non-representable margin, keeps line height and bakes a stylesheet text-transform into the words", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>.copy { line-height: 1.5; text-transform: uppercase; margin: 12px; }</style></head><body><p class="copy">Copy</p></body></html>`,
    });

    const unsupported = result.report.warnings.filter((warning) => warning.code === "unsupported-feature");
    expect(unsupported).toEqual(expect.arrayContaining([expect.objectContaining({ detail: expect.stringContaining("margin") })]));
    expect(unsupported.some((warning) => warning.detail.includes("line-height"))).toBe(false);
    expect(unsupported.some((warning) => warning.detail.includes("text-transform"))).toBe(false);
    textWith(result.document, "COPY");
    expect(blocksOf(result.document).find((block) => block.type === "text")?.properties.lineHeight).toBe(1.5);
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

  it("leaves out content a stylesheet hides on desktop and keeps what a phone-only rule hides", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>.mobileversion, .preheader { display: none !important; } .soft { display: none; } @media screen and (max-width: 480px) { .desk { display: none !important; } .mobileversion { display: block !important; } }</style></head><body><table width="600"><tr class="mobileversion"><td><p>Mobile footer band</p></td></tr><tr><td><p class="desk">Desktop copy</p></td></tr><tr><td><p class="soft" style="display:block">Shown inline</p></td></tr><tr><td><p class="soft">Soft hidden</p></td></tr></table></body></html>`,
    });
    const text = JSON.stringify(result.document);
    /*
      A top-level rule hides the mobile band in every desktop inbox; the
      phone-only rule inside the media query does not apply there. An
      inline display beats a rule that is not !important.
    */
    expect(text).not.toContain("Mobile footer band");
    expect(text).not.toContain("Soft hidden");
    expect(text).toContain("Desktop copy");
    expect(text).toContain("Shown inline");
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

  it("maps an inset table's own box onto the row it becomes inside the band", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600" bgcolor="#b5f1f9"><tr><td style="padding:12px 24px"><table width="100%" bgcolor="#ffffff" style="border-radius:8px;border:2px solid #027e6f"><tr><td style="padding:16px"><p>Grammarly Pro</p></td></tr></table></td></tr></table></body></html>`,
    });
    const text = textWith(result.document, "Grammarly Pro");
    const [column, row, section] = ancestorsOf(result.document, text.id);
    expect(column).toMatchObject({ type: "column", properties: expect.objectContaining({ paddingTop: 16, paddingLeft: 16 }) });
    expect(row).toMatchObject({ type: "row", properties: expect.objectContaining({ backgroundColor: "#ffffff", borderRadius: 8, borderSize: 2, borderColor: "#027e6f" }) });
    expect(section!.type).toBe("section");
    expect(String(section!.properties.innerBackgroundColor).toLowerCase()).toBe("#b5f1f9");
    expect(section!.properties).toMatchObject({ paddingLeft: 24, paddingRight: 24, paddingTop: 12, paddingBottom: 12 });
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

  it("places a table narrower than its space as a centered row of its measured width", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><table width="92%" align="center"><tr><td><p>Inset copy</p></td></tr></table></td></tr></table></body></html>`,
    });
    const [column, row] = ancestorsOf(result.document, textWith(result.document, "Inset copy").id);
    expect(row!.properties.align).toBe("center");
    expect(column!.properties.width).toBe(552);
  });

  it("keeps the content of a rounded table's nested tables inside its box", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600" bgcolor="#ffffff"><tr><td style="padding:0 40px"><table width="100%" bgcolor="#e8ebe6" style="border-radius:15px"><tr><td style="padding:20px"><table width="100%"><tr><td><img src="https://example.com/xero.png" width="40" alt="Xero"></td></tr></table><table width="100%"><tr><td><h3>How do I connect?</h3></td></tr></table><p>It is quick.</p></td></tr></table></td></tr></table></body></html>`,
    });
    const rounded = blocksOf(result.document).filter((block) => block.properties.borderRadius === 15);
    expect(rounded).toHaveLength(1);
    expect(rounded[0]!.properties.backgroundColor).toBe("#e8ebe6");
    expect(leavesUnder(result.document, rounded[0]!.id).map((leaf) => leaf.type)).toEqual(["image", "text", "text"]);
  });

  it("reads a padding shorthand that starts with a bare zero", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td style="padding:0 30px 35px"><p>Copy</p></td></tr></table></body></html>`,
    });
    const section = ancestorsOf(result.document, textWith(result.document, "Copy").id).at(-1)!;
    expect(section.properties).toMatchObject({ paddingTop: 0, paddingRight: 30, paddingBottom: 35, paddingLeft: 30 });
  });

  it("measures the content width from the outermost fixed-width container", () => {
    const result = importHtmlEmail({
      html: `<html><body><div style="max-width:700px"><table width="100%" bgcolor="#f5f5f5"><tr><td style="padding:10px 50px"><table width="100%" bgcolor="#d5fae2"><tr><td><h1>HERE'S 50% OFF</h1></td></tr></table></td></tr></table></div></body></html>`,
    });
    expect((result.document.root as { properties: { globals: { contentWidth?: number } } }).properties.globals.contentWidth).toBe(700);
    const [, row, section] = ancestorsOf(result.document, textWith(result.document, "50% OFF").id);
    expect(row!.properties.backgroundColor).toBe("#d5fae2");
    expect(section!.properties).toMatchObject({ innerBackgroundColor: "#f5f5f5", paddingLeft: 50, paddingRight: 50 });
  });

  it("takes the narrower box inside a page-colored wrapper as the content width", () => {
    const result = importHtmlEmail({
      html: `<html><body style="background-color:#f5f5f5"><div style="background-color:#f5f5f5;max-width:700px"><table width="100%" bgcolor="#f5f5f5"><tr><td style="padding:0 50px"><div style="background-color:#ffffff;max-width:600px"><table width="100%" bgcolor="#ffffff"><tr><td><p>Inside the email</p></td></tr></table></div></td></tr></table></div></body></html>`,
    });
    const globals = (result.document.root as { properties: { globals: Record<string, unknown> } }).properties.globals;
    expect(globals).toMatchObject({ contentWidth: 600, emailBackgroundColor: "#f5f5f5" });
    const section = ancestorsOf(result.document, textWith(result.document, "Inside the email").id).at(-1)!;
    expect(section.properties).toMatchObject({ innerBackgroundColor: "#ffffff", paddingLeft: 0, paddingRight: 0 });
  });

  it("keeps a drawn table of stacked rows as one box holding a row per table row", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600" bgcolor="#ffffff"><tr><td style="padding:0 40px"><table width="100%" bgcolor="#ECEFEB" style="border-radius:15px"><tr><td align="center" style="padding-top:35px"><img src="https://example.com/xero.png" width="50" alt="Xero"></td></tr><tr><td style="padding:15px 30px 10px"><h2>How do I connect?</h2></td></tr><tr><td style="padding:0 30px 35px"><p>It is quick.</p></td></tr></table></td></tr></table></body></html>`,
    });
    const boxes = blocksOf(result.document).filter((block) => block.properties.borderRadius === 15);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]!.type).toBe("column");
    expect(boxes[0]!.childrenIds.map((id) => blockOf(result.document, id).type)).toEqual(["row", "row", "row"]);
    expect(leavesUnder(result.document, boxes[0]!.id).map((leaf) => leaf.type)).toEqual(["image", "text", "text"]);
    const headingColumn = ancestorsOf(result.document, textWith(result.document, "How do I connect").id)[0]!;
    expect(headingColumn.properties).toMatchObject({ paddingTop: 15, paddingLeft: 30, paddingRight: 30, paddingBottom: 10 });
  });

  it("turns a table nested in a cell into a row nested in that cell's column", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td width="45"><img src="https://example.com/fathom.png" width="45" alt="Fathom"></td><td><table width="100%"><tbody><tr><td><p>Fathom</p></td><td width="48"><img src="https://example.com/free.png" width="40" alt="Free"></td><td width="36"><p>$180</p></td></tr></tbody></table></td></tr></table></body></html>`,
    });
    expect((result.document.root as { childrenIds: string[] }).childrenIds).toHaveLength(1);
    const [innerColumn, innerRow, hostColumn, outerRow] = ancestorsOf(result.document, textWith(result.document, "$180").id);
    expect([innerColumn!.type, innerRow!.type, hostColumn!.type, outerRow!.type]).toEqual(["column", "row", "column", "row"]);
    expect(innerRow!.childrenIds).toHaveLength(3);
    expect(outerRow!.childrenIds).toHaveLength(2);
    const outerWidths = outerRow!.childrenIds.map((id) => blockOf(result.document, id).properties.widthPercent as number);
    expect(outerWidths[0]).toBeLessThan(10);
    expect(outerWidths[1]).toBeGreaterThan(90);
  });

  it("keeps inline-block builder columns side by side and drops empty gutters", () => {
    const column = (text: string) =>
      `<div class="dys-column-per-32" style="display:inline-block;width:100%"><table><tr><td><p>${text}</p></td></tr></table></div>`;
    const gutter = `<div class="dys-column-per-2" style="display:inline-block;width:100%"><table bgcolor="#ffffff"><!-- spacer --></table></div>`;
    const result = importHtmlEmail({
      html: `<html><head><style>@media only screen and (min-width:480px){.dys-column-per-32{width:32%!important}.dys-column-per-2{width:2%!important}}</style></head><body><table width="600" bgcolor="#004038"><tr><td style="font-size:0">${column("Upgrade")}<!--[if mso]></td><td><![endif]-->${gutter}${column("Email gifts")}${gutter}${column("Activate")}</td></tr></table></body></html>`,
    });
    const rows = blocksOf(result.document).filter((block) => block.type === "row");
    const threeUp = rows.find((row) => row.childrenIds.length === 3);
    expect(threeUp).toBeDefined();
    expect(threeUp!.childrenIds.map((id) => leavesUnder(result.document, id).map((leaf) => JSON.stringify(leaf.properties.text)).join(""))).toEqual([
      expect.stringContaining("Upgrade"),
      expect.stringContaining("Email gifts"),
      expect.stringContaining("Activate"),
    ]);
  });

  it("stacks inline-block columns that each fill the line", () => {
    const column = (text: string) =>
      `<div class="mj-column-per-100" style="display:inline-block;width:100%"><table width="100%"><tr><td><p>${text}</p></td></tr></table></div>`;
    const result = importHtmlEmail({
      html: `<html><head><style>@media only screen and (min-width:480px){.mj-column-per-100{width:100%!important}}</style></head><body><div style="max-width:600px">${column("First")}${column("Second")}</div></body></html>`,
    });
    expect(blocksOf(result.document).some((block) => block.type === "row")).toBe(false);
    const order = ["First", "Second"].map((phrase) => JSON.stringify(result.document).indexOf(phrase));
    expect(order[0]).toBeLessThan(order[1]!);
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

  it("keeps floated tables side by side when a break or a block sits around them", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><br><table width="49%" align="left"><tr><td><p>Step list</p></td></tr></table><table width="49%" align="right"><tr><td><p>Two steps left</p></td></tr></table><div><p>Below the pair</p></div><br></td></tr></table></body></html>`,
    });

    const steps = ancestorsOf(result.document, textWith(result.document, "Step list").id);
    const pair = steps.find((block) => block.type === "row" && block.childrenIds.length === 2);
    expect(pair).toBeDefined();
    expect(leavesUnder(result.document, pair!.id).map((leaf) => JSON.stringify(leaf.properties.text))).toEqual([
      expect.stringContaining("Step list"),
      expect.stringContaining("Two steps left"),
    ]);
    expect(ancestorsOf(result.document, textWith(result.document, "Below the pair").id).some((block) => block.id === pair!.id)).toBe(false);
    /*
      Each float's 49% is its share of the pair, not a second 49% inside it.
    */
    const narrowed = blocksOf(result.document).filter((block) => block.type === "column" && typeof block.properties.width === "number" && (block.properties.width as number) < 200);
    expect(narrowed).toEqual([]);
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
    const images = blocksOf(result.document).filter((block) => block.type === "image");
    expect(images).toHaveLength(2);
    const outerRows = images.map((image) => ancestorsOf(result.document, image.id).filter((block) => block.type === "row").at(-1)!);
    expect(outerRows[0]!.id).toBe(outerRows[1]!.id);
    const outerColumns = images.map((image) => ancestorsOf(result.document, image.id).find((block) => block.parentId === outerRows[0]!.id)!.id);
    expect(outerColumns[0]).not.toBe(outerColumns[1]);
    expect(images.map((image) => image.properties.align)).toEqual(["right", "left"]);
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

  it("aligns side-by-side cells vertically as HTML does, centered unless they say otherwise", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td valign="middle"><p>Monthly</p></td><td style="vertical-align:bottom"><p>$15.00 USD</p><p>per month</p></td><td valign="top"><p>Top</p></td><td><p>Select</p></td></tr></table></body></html>`,
    });
    const row = blocksOf(result.document).find((block) => block.type === "row" && block.childrenIds.length === 4)!;
    expect(row.childrenIds.map((id) => blockOf(result.document, id).properties.verticalAlign)).toEqual(["middle", "bottom", undefined, "middle"]);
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

  it("keeps a cell's fixed height as the column's minimum height", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="left" height="82" valign="middle"><img src="https://example.com/logo.png" width="157" height="34" alt="Logo"></td><td align="right" style="height:82px;vertical-align:bottom"><a href="https://example.com" style="font-size:14px;line-height:20px">Redeem your offer</a></td></tr></table></body></html>`,
    });
    const columns = blocksOf(result.document).filter((block) => block.type === "column");
    expect(columns.map((column) => [column.properties.minHeight, column.properties.verticalAlign])).toEqual([[82, "middle"], [82, "bottom"]]);
  });

  it("centers a narrow fixed-width row with its cells at their pixel widths", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center"><h2>Follow us</h2><table align="center" width="320"><tr><td align="center" width="80"><p>a</p></td><td align="center" width="80"><p>b</p></td><td align="center" width="80"><p>c</p></td><td align="center" width="80"><p>d</p></td></tr></table></td></tr></table></body></html>`,
    });
    const row = blocksOf(result.document).find((block) => block.type === "row" && block.childrenIds.length === 4)!;
    expect(row.properties.align).toBe("center");
    expect(row.childrenIds.map((id) => blockOf(result.document, id).properties.width)).toEqual([80, 80, 80, 80]);
  });

  it("does not count a text cell's padding on both its box and its text", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center" style="font-size:14px;padding-left:45px;padding-right:45px">View web version and unsubscribe here.</td></tr></table></body></html>`,
    });
    const text = textWith(result.document, "View web version");
    const holder = ancestorsOf(result.document, text.id)[0]!;
    expect(holder.properties.paddingLeft).toBe(45);
    expect(text.properties.paddingLeft ?? 0).toBe(0);
  });

  it("places a button by its surroundings, not by the fill cell that centers its label", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="left"><table style="border-collapse:separate"><tr><td align="center" bgcolor="#027E6F"><a href="https://example.com/pro" style="background:#027E6F;color:#ffffff;display:inline-block;padding:16px 32px">Get Pro</a></td></tr></table></td></tr></table></body></html>`,
    });
    const button = Object.values(result.document).find((block) => block.type === "button") as { properties: { align?: string } };
    expect(button.properties.align).toBe("left");
  });

  it("keeps a div holding only a non-breaking space as a blank line of its text size", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td style="font-size:40px;color:#ffffff;background:#3bcdb0"><div>&nbsp;</div>You're almost finished!</td></tr></table></body></html>`,
    });

    const spacers = blocksOf(result.document).filter((block) => block.type === "spacer");
    expect(spacers.map((block) => block.properties.height)).toEqual([48]);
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

  it("draws a shrink-wrapped cell's fill as the button it holds, and keeps a full-width cell's fill as a band", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center"><table><tr><td bgcolor="#027E6F" style="background:#027E6F;border-radius:6px;padding:16px 32px"><a href="https://example.com/pro" style="color:#ffffff">Get Pro</a></td></tr></table></td></tr></table><table width="600"><tr><td style="background-color:#004038;padding:20px"><a href="https://example.com/more" style="color:#ffffff">Learn more</a></td></tr></table></body></html>`,
    });
    const button = blocksOf(result.document).find((block) => block.type === "button")!;
    expect(button.properties).toMatchObject({ label: "Get Pro", backgroundColor: expect.stringMatching(/^#027e6f$/i), borderRadius: 6, verticalPadding: 16, horizontalPadding: 32, align: "center" });
    expect(ancestorsOf(result.document, button.id).some((block) => block.properties.backgroundColor !== undefined)).toBe(false);
    const link = blocksOf(result.document).find((block) => block.type === "link")!;
    const band = ancestorsOf(result.document, link.id).at(-1)!;
    expect(band.properties.innerBackgroundColor).toBe("#004038");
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

  it("keeps a heading and the table below it in one cell's box, counting its inset once", () => {
    const html = `<html><body><table width="600"><tr><td style="padding:36px 40px 8px"><p style="margin:0 0 28px">What it checks</p><table width="100%"><tr><td width="96"><img src="https://cdn.test/icon.png" width="72" alt=""></td><td><p>Patterns, not guesses</p></td></tr></table></td></tr></table></body></html>`;
    const { document } = importHtmlEmail({ html });
    const heading = textWith(document, "What it checks");
    const section = blockOf(document, heading.parentId!);
    expect(section.type).toBe("section");
    expect(section.properties).toMatchObject({ paddingTop: 36, paddingBottom: 8, paddingLeft: 40, paddingRight: 40 });
    expect(heading.properties.paddingBottom).toBe(28);
    expect(section.childrenIds.map((id) => blockOf(document, id).type)).toEqual(["text", "row"]);
    const row = blockOf(document, section.childrenIds[1]!);
    expect(row.childrenIds.map((id) => blockOf(document, id).properties.paddingTop)).toEqual([0, 0]);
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

  it("nests a cell's own side-by-side table as a row inside that cell's column", () => {
    const inner = `<table><tr><td><p>Left words here</p></td><td><p>Right words here</p></td></tr></table>`;
    const html = `<html><body><table width="600"><tr><td>${inner}</td><td><p>Beside it</p></td></tr></table></body></html>`;
    const { document } = importHtmlEmail({ html });
    const outerRow = ancestorsOf(document, textWith(document, "Beside it").id)[1]!;
    expect(outerRow.childrenIds).toHaveLength(2);
    const [firstColumn, secondColumn] = outerRow.childrenIds;
    const nestedRow = blockOf(document, blockOf(document, firstColumn!).childrenIds[0]!);
    expect(nestedRow.type).toBe("row");
    expect(nestedRow.childrenIds.map((id) => JSON.stringify(leavesUnder(document, id).map((leaf) => leaf.properties.text)))).toEqual([
      expect.stringContaining("Left words"),
      expect.stringContaining("Right words"),
    ]);
    expect(JSON.stringify(leavesUnder(document, secondColumn!).map((leaf) => leaf.properties.text))).toContain("Beside it");
  });
});

describe("generic layout mapping", () => {
  it("reads a cell holding only invisible characters in a span as a spacer of its line height", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><p>Above</p></td></tr><tr><td style="font-size:36px;line-height:36px"><span>&#8202;</span></td></tr><tr><td><p>Below</p></td></tr></table></body></html>`,
    });
    const spacers = blocksOf(document).filter((block) => block.type === "spacer");
    expect(spacers.map((spacer) => spacer.properties.height)).toEqual([36]);
  });

  it("keeps a line of inline links as one paragraph, as a browser lays them out", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center" style="color:#ffffff"><a href="https://example.com/a" style="display:inline-block;padding:0 12px">Makeup</a> <a href="https://example.com/b" style="display:inline-block;padding:0 12px">Fragrances</a> <a href="https://example.com/c" style="display:inline-block;padding:0 12px">Accessories</a></td></tr></table></body></html>`,
    });
    const text = textWith(document, "Makeup");
    expect(JSON.stringify(text.properties.text)).toContain("Fragrances");
    expect(blocksOf(document).filter((block) => block.type === "link")).toEqual([]);
  });

  it("keeps the gap that padding or margin puts around inline links, so a menu never runs together", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center"><a href="https://example.com/u" style="padding:0 12px">Unsubscribe</a><a href="https://example.com/c" style="margin-left:16px">Contact us</a></td></tr></table></body></html>`,
    });
    const runs = (JSON.parse(JSON.stringify(textWith(document, "Unsubscribe").properties.text)).content[0].content as { text: string }[]).map((run) => run.text).join("");
    expect(runs).toMatch(/Unsubscribe[\s\u2002\u00a0]+Contact us/);
  });

  it("bakes text-transform into the words, so uppercase labels stay uppercase", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><p style="text-transform:uppercase">New arrivals</p><a href="https://example.com" style="display:inline-block;background:#111111;color:#ffffff;padding:12px 24px;text-transform:uppercase">Shop now</a></td></tr></table></body></html>`,
    });
    expect(JSON.stringify(textWith(document, "NEW ARRIVALS").properties.text)).toContain("NEW ARRIVALS");
    const button = blocksOf(document).find((block) => block.type === "button");
    expect(button?.properties.label).toBe("SHOP NOW");
  });

  it("lets an image's inline style width beat its width attribute, as browsers do", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td width="50%"><img src="https://example.com/a.png" alt="Fluid" width="614" style="width:100%;height:auto"></td><td width="50%"><img src="https://example.com/b.png" alt="Fixed" width="614" style="width:120px"></td></tr></table></body></html>`,
    });
    const images = blocksOf(document).filter((block) => block.type === "image");
    expect(images.map((image) => image.properties.width)).toEqual([undefined, 120]);
  });

  it("keeps the line height and letter spacing a text block was set in", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td style="font-size:11px;line-height:15px;color:#555">Fine print that sits tight under the offer.</td></tr><tr><td style="line-height:1.6"><span style="font-size:20px;letter-spacing:3px">EYEBROW LABEL</span></td></tr><tr><td><p>Plain copy</p></td></tr></table></body></html>`,
    });
    const texts = blocksOf(document).filter((block) => block.type === "text").map((block) => block.properties);
    expect(texts).toHaveLength(3);
    expect(texts[0].lineHeight).toBeCloseTo(15 / 11, 2);
    expect(texts[1].lineHeight).toBeCloseTo(1.6, 2);
    expect(texts[1].letterSpacing).toBe(3);
    /*
      Copy that sets no line height keeps the browser's normal spacing
      rather than the editor's 24px default.
    */
    expect(texts[2].lineHeight).toBe(1.2);
    expect(texts[2].letterSpacing).toBeUndefined();
  });

  it("turns an empty paragraph drawn with a top border into a divider, whatever order the border is written in", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><p>Above</p></td></tr><tr><td style="font-size:0px;padding:0"><p style="border-top:solid 1px #ececec;font-size:1px;margin:0px auto;width:100%;"></p></td></tr><tr><td><p>Below</p></td></tr></table></body></html>`,
    });
    const leaves = blocksOf(document).filter((block) => ["text", "divider", "spacer"].includes(block.type));
    expect(leaves.map((block) => block.type)).toEqual(["text", "divider", "text"]);
    expect(leaves[1].properties).toMatchObject({ color: "#ececec", thickness: 1 });
  });

  it("keeps a blank paragraph as the line of space it shows", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><div style="font-size:14px;line-height:1.2"><p style="margin:0;font-size:16px">One</p><p style="margin:0;font-size:16px">&nbsp;</p><p style="margin:0;font-size:16px">Two</p></div></td></tr></table></body></html>`,
    });
    const leaves = blocksOf(document).filter((block) => block.type === "text" || block.type === "spacer");
    expect(leaves.map((block) => block.type)).toEqual(["text", "spacer", "text"]);
    expect(leaves[1].properties.height).toBe(19);
  });

  it("reads malformed markup in the order a browser shows it", () => {
    /*
      Content placed straight inside a table, outside any cell, is moved
      ahead of the table by every browser.
    */
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><p>Cell copy</p></td></tr><p>Stray copy</p></table><table width="600"><tr><td><p>Next table</p></td></tr></table></body></html>`,
    });
    const order = blocksOf(document)
      .filter((block) => block.type === "text")
      .map((block) => JSON.stringify(block.properties.text).match(/(Cell|Stray) copy|Next table/)?.[0]);
    expect(order).toEqual(["Stray copy", "Cell copy", "Next table"]);
  });

  it("never sizes an image wider than the column it lands in", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600" style="table-layout:fixed"><tr><td style="width:auto"><table><tr><td style="width:600px"><img src="https://example.com/a.jpg" alt="Left" width="600" style="width:100%"></td></tr></table></td><td style="width:auto"><table><tr><td style="width:600px"><img src="https://example.com/b.jpg" alt="Right" width="600" style="width:100%"></td></tr></table></td></tr></table></body></html>`,
    });
    const widths = blocksOf(document).filter((block) => block.type === "image").map((image) => image.properties.width as number | undefined);
    expect(widths).toHaveLength(2);
    for (const width of widths) expect(width === undefined || width <= 300).toBe(true);
  });

  it("sizes a fluid image by the fixed-width cell that holds it", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td width="50%" align="center"><table><tr><td style="width:100px"><img src="https://example.com/icon.png" alt="Icon" width="100" style="width:100%;height:auto"></td></tr></table><p>Layout</p></td><td width="50%"><p>Other</p></td></tr></table></body></html>`,
    });
    const image = blocksOf(document).find((block) => block.type === "image");
    expect(image?.properties.width).toBe(100);
  });

  it("keeps an image's set size so the email holds its space before it loads", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><img src="https://example.com/a.jpg" alt="Hero" width="600" height="748"></td></tr><tr><td><img src="https://example.com/b.jpg" alt="Styled" style="width:300px;height:150px"></td></tr><tr><td><img src="https://example.com/c.jpg" alt="Fluid" width="100%"></td></tr></table></body></html>`,
    });
    const images = blocksOf(document).filter((block) => block.type === "image");
    expect(images.map((image) => image.properties.naturalSize)).toEqual([{ width: 600, height: 748 }, { width: 300, height: 150 }, undefined]);
  });

  it("adds no row for tables and cells that draw nothing around their content", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="100%"><tr><td><table width="100%"><tr><td><table width="100%"><tr><td><p>Deep copy</p></td></tr></table></td></tr></table></td></tr></table></body></html>`,
    });
    const text = textWith(document, "Deep copy");
    expect(blockOf(document, text.parentId!).type).toBe("section");
    expect(blocksOf(document).some((block) => block.type === "row")).toBe(false);
  });

  it("turns cellspacing and border-spacing into the gap between columns", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600" cellspacing="12"><tr><td><p>One</p></td><td><p>Two</p></td></tr></table><table width="600" style="border-spacing:8px"><tr><td><p>Three</p></td><td><p>Four</p></td></tr></table></body></html>`,
    });
    const rows = blocksOf(document).filter((block) => block.type === "row");
    expect(rows.map((row) => row.properties.gap)).toEqual([12, 8]);
  });

  it("turns an empty fixed-width gutter cell between columns into the row's gap, so a link group keeps its spacing", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="right"><table align="right" style="width:1%"><tr><td style="white-space:nowrap"><a href="https://example.com/a">Fleece</a></td><td width="18" style="width:18px;font-size:0px;line-height:0px">&nbsp;</td><td style="white-space:nowrap"><a href="https://example.com/b">Repairs</a></td></tr></table></td></tr></table></body></html>`,
    });
    const fleece = blocksOf(document).find((block) => block.type === "link" && JSON.stringify(block.properties).includes("Fleece"))!;
    const row = ancestorsOf(document, fleece.id).find((block) => block.type === "row")!;
    expect(row.properties.gap).toBe(18);
    expect(row.childrenIds).toHaveLength(2);
    expect(row.childrenIds.every((id) => blockOf(document, id).childrenIds.length > 0)).toBe(true);
  });

  it("maps a cell's border, corners, gradient and shadow onto its column", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td style="border:2px dashed #cccccc;border-radius:12px;background-image:linear-gradient(90deg,#ff0000,#0000ff);box-shadow:0 4px 12px rgba(0,0,0,0.2);padding:10px"><p>Boxed</p></td><td><p>Plain</p></td></tr></table></body></html>`,
    });
    const column = ancestorsOf(document, textWith(document, "Boxed").id)[0]!;
    expect(column.properties).toMatchObject({
      borderSize: 2,
      borderColor: "#cccccc",
      borderStyle: "dashed",
      borderRadius: 12,
      backgroundGradient: { from: "#ff0000", to: "#0000ff", angle: 90 },
      shadow: { x: 0, y: 4, blur: 12, color: "rgba(0,0,0,0.2)" },
      paddingTop: 10,
    });
    const plain = ancestorsOf(document, textWith(document, "Plain").id)[0]!;
    expect(plain.properties.borderSize).toBeUndefined();
  });

  it("pads every cell by the table's cellpadding when a cell sets none", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600" cellpadding="14"><tr><td><p>Padded</p></td><td style="padding:2px"><p>Own</p></td></tr></table></body></html>`,
    });
    expect(ancestorsOf(document, textWith(document, "Padded").id)[0]!.properties).toMatchObject({ paddingTop: 14, paddingLeft: 14 });
    expect(ancestorsOf(document, textWith(document, "Own").id)[0]!.properties).toMatchObject({ paddingTop: 2, paddingLeft: 2 });
  });

  it("places an image at the left unless the cell or table around it centers it", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><img src="https://cdn.test/a.png" width="100" alt="a"></td></tr><tr><td align="center"><img src="https://cdn.test/b.png" width="100" alt="b"></td></tr><tr><td><img src="https://cdn.test/c.png" width="100" alt="c" style="display:block;margin:0 auto"></td></tr></table></body></html>`,
    });
    const images = blocksOf(document).filter((block) => block.type === "image");
    expect(images.map((image) => image.properties.align)).toEqual(["left", "center", "center"]);
  });

  it("never nests rows deeper than the editor allows and keeps the innermost content in reading order", () => {
    const nest = (inner: string, label: string) => `<table width="100%" bgcolor="#eeeeee"><tr><td style="padding:4px"><p>${label}</p></td><td style="padding:4px">${inner}</td></tr></table>`;
    const html = `<html><body>${nest(nest(nest(nest(nest("<p>Innermost</p>", "Fifth"), "Fourth"), "Third"), "Second"), "First")}</body></html>`;
    const { document } = importHtmlEmail({ html });
    for (const sectionId of (document.root as { childrenIds: string[] }).childrenIds) {
      expect(rowDepth(document, sectionId)).toBeLessThanOrEqual(3);
    }
    const json = JSON.stringify(leavesUnder(document, (document.root as { childrenIds: string[] }).childrenIds[0]!).map((leaf) => leaf.properties.text));
    const order = ["First", "Second", "Third", "Fourth", "Fifth", "Innermost"].map((label) => json.indexOf(label));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect([...order].sort((left, right) => left - right)).toEqual(order);
  });

  it("reads a bgcolor written as bare hex digits as that color", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><h2>Above</h2><table width="160" align="center" bgcolor="5caad2"><tr><td style="padding:10px"><p>SHOP NOW</p></td></tr></table></td></tr></table></body></html>`,
    });
    const column = ancestorsOf(document, textWith(document, "SHOP NOW").id)[0]!;
    expect(column.properties).toMatchObject({ backgroundColor: "#5caad2", width: 160 });
  });

  it("lays images set inline in one cell side by side, placed where the cell aligns them", () => {
    const icon = (name: string) => `<a href="https://x.test/${name}"><img src="https://cdn.test/${name}.png" width="24" alt="${name}"></a>`;
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center">${icon("facebook")} ${icon("instagram")} ${icon("x")}</td></tr></table></body></html>`,
    });
    const row = blocksOf(document).find((block) => block.type === "row")!;
    expect(row.properties.align).toBe("center");
    /*
      Each column is as wide as its icon: a "fit" column would shrink an
      image capped at max-width:100% to nothing.
    */
    expect(row.childrenIds.map((id) => blockOf(document, id).properties.width)).toEqual([24, 24, 24]);
    expect(row.childrenIds.map((id) => blockOf(document, blockOf(document, id).childrenIds[0]!).properties.alt)).toEqual(["facebook", "instagram", "x"]);
  });

  it("keeps inline images side by side when line breaks pad them above and below", () => {
    const image = (name: string, width: number) => `<img src="https://cdn.test/${name}.gif" width="${width}" height="56">`;
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td style="text-align:center;font-size:16px"><br>${image("a", 62)} ${image("b", 68)} ${image("c", 61)}<br><br></td></tr></table></body></html>`,
    });

    const row = blocksOf(document).find((block) => block.type === "row")!;
    expect(row.childrenIds.map((id) => blockOf(document, id).properties.width)).toEqual([62, 68, 61]);
    /*
      The spaces between the images draw a gap a quarter of the font size
      wide; images written back to back touch.
    */
    expect(row.properties.gap).toBe(4);
    const touching = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td style="font-size:16px">${image("a", 62)}${image("b", 68)} </td></tr></table></body></html>`,
    });
    expect(blocksOf(touching.document).find((block) => block.type === "row")!.properties.gap).toBe(0);
    /*
      One break above makes one blank line; of the two below, the last ends
      the line the images sit on, so one blank line there too.
    */
    const section = blocksOf(document).find((block) => block.type === "section")!;
    expect(section.childrenIds.map((id) => blockOf(document, id).type)).toEqual(["spacer", "row", "spacer"]);
  });

  it("turns line breaks standing alone between blocks into blank lines", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td style="font-size:18px"><br><table width="100%"><tr><td><p>Steps</p></td></tr></table><br><br><table width="100%"><tr><td><p>Thanks</p></td></tr></table></td></tr></table></body></html>`,
    });

    const spacers = blocksOf(document).filter((block) => block.type === "spacer").map((block) => block.properties.height);
    /*
      One break alone is one blank line of the cell's text (18px at 1.2);
      two in a row are two.
    */
    expect(spacers).toEqual([22, 43]);
  });

  it("gives line breaks no height in a cell set to font-size 0", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td style="font-size:0px;line-height:0px"><table width="100%"><tr><td style="font-size:16px"><p>Shop now</p></td></tr></table><br/><br/><table width="100%"><tr><td style="font-size:16px"><p>Products</p></td></tr></table></td></tr></table></body></html>`,
    });

    /*
      Builders zero the font size around a layout table, so the breaks
      between its tables draw nothing in a browser.
    */
    expect(blocksOf(document).filter((block) => block.type === "spacer")).toEqual([]);
  });

  it("keeps loose text between headings as paragraphs of its own", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><h1>Heading 1</h1><strong>Getting started:</strong> Customize your template.<br><br>After you enter your content, <a href="https://example.com/x">style it</a>.<h2>Heading 2</h2></td></tr></table></body></html>`,
    });
    const texts = blocksOf(document).filter((block) => block.type === "text").map((block) => JSON.stringify(block.properties.text));
    expect(texts).toHaveLength(3);
    expect(texts[1]).toContain("Getting started:");
    expect(texts[1]).toContain("After you enter your content");
    expect(texts[2]).toContain("Heading 2");
  });

  it("keeps a button whose link cannot be used, with a placeholder link to set", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><a href="http://" style="background-color:#ff6f6f;color:#ffffff;display:inline-block;line-height:45px;text-align:center;width:155px">My Account</a></td></tr>
      <tr><td><a href="javascript:alert(1)" style="background-color:#f5774e;color:#ffffff;display:inline-block;padding:12px 24px">Review settings</a></td></tr></table></body></html>`,
    });

    const buttons = blocksOf(result.document).filter((block) => block.type === "button");
    expect(buttons.map((button) => button.properties)).toEqual([
      expect.objectContaining({ label: "My Account", href: "#", backgroundColor: "#ff6f6f" }),
      expect.objectContaining({ label: "Review settings", href: "#", backgroundColor: "#f5774e" }),
    ]);
    expect(JSON.stringify(result.document)).not.toContain("javascript");
    expect(result.report.warnings.some((warning) => warning.code === "unsafe-url-removed")).toBe(true);
  });

  it("sizes a button drawn with width and line height instead of padding", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td><a href="https://example.com/rate/1" style="background-color:#ffffff;border:1px solid #e3e3e3;color:#89898d;display:inline-block;font-size:16px;line-height:30px;text-align:center;width:30px">1</a></td></tr>
      <tr><td><a href="https://example.com/account" style="background-color:#ff6f6f;color:#ffffff;display:inline-block;font-size:14px;line-height:45px;text-align:center;width:155px">My Account</a></td></tr></table></body></html>`,
    });

    const [rating, account] = blocksOf(result.document).filter((block) => block.type === "button").map((button) => button.properties);
    /*
      A 30px box around one digit leaves about 11px a side, not the 24px
      default that made ten of them overflow their row.
    */
    expect(rating).toMatchObject({ label: "1", horizontalPadding: 11, verticalPadding: 5 });
    expect(account).toMatchObject({ label: "My Account", horizontalPadding: 39, verticalPadding: 14 });
  });

  it("sizes a button from the line height its label sets, not one it inherits", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>body { font-size: 14px; line-height: 1.5em; }</style></head><body><table width="600"><tr><td width="229"><div style="text-align:center;background-color:#48be19"><a href="#"><table width="100%"><tr><td style="background-color:#48be19;color:#ffffff;font-size:16px;line-height:45px;text-align:center;width:229px"><span style="color:#ffffff">Review Account Settings</span></td></tr></table></a></div></td></tr></table></body></html>`,
    });

    const button = blocksOf(result.document).find((block) => block.type === "button");
    /*
      The 45px line around the 16px label draws the button; the body's
      inherited 21px line would shrink it to a thin bar.
    */
    expect(button?.properties).toMatchObject({ label: "Review Account Settings", verticalPadding: 13 });
  });

  it("sizes a button from the line height set on the wrapper that hugs its link", () => {
    const result = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="center"><table><tr><td bgcolor="#d2973b"><div style="color:#ffffff;font-size:16px;line-height:20px;text-align:center;background-color:#d2973b"><a href="#" style="color:#ffffff;text-decoration:none">LET'S CELEBRATE</a></div></td></tr></table></td></tr></table></body></html>`,
    });

    const button = blocksOf(result.document).find((block) => block.type === "button");
    /*
      The wrapper sets a 20px line around the 16px label, so the button is
      drawn tight rather than with the 12px default.
    */
    expect(button?.properties).toMatchObject({ label: "LET'S CELEBRATE", verticalPadding: 0 });
  });

  it("colors a button label with the color set on the label inside the link", () => {
    const result = importHtmlEmail({
      html: `<html><head><style>a { color: #89898d; }</style></head><body><table width="600"><tr><td width="229"><div style="text-align:center;background-color:#48be19"><a href="#"><table width="100%"><tr><td style="background-color:#48be19;font-size:16px;line-height:45px;text-align:center;width:229px"><span style="color:#ffffff">Review Account Settings</span></td></tr></table></a></div></td></tr></table></body></html>`,
    });

    const button = blocksOf(result.document).find((block) => block.type === "button");
    expect(button?.properties).toMatchObject({ label: "Review Account Settings", textColor: expect.stringMatching(/^#ffffff$/i) });
  });

  it("keeps a lone link with a placeholder href so its text is not lost", () => {
    const { document } = importHtmlEmail({
      html: `<html><body><table width="600"><tr><td align="right"><a href="#" style="color:#027E6F">Redeem your offer</a><img src="https://cdn.test/arrow.png" width="20" alt="arrow"></td></tr></table></body></html>`,
    });
    const link = blocksOf(document).find((block) => block.type === "link");
    expect(link?.properties).toMatchObject({ text: "Redeem your offer", href: "#", align: "right" });
  });
});

describe("fractional widths", () => {
  /*
    Design tools export widths such as max-width:316.2px on the div around
    an image. Columns keep whole pixels, so a fractional width once failed
    the whole import as an invalid document instead of being rounded.
  */
  const imageBlock = (width: string) =>
    `<table width="100%" role="presentation"><tr><td style="width:100%;padding-left:20px;padding-right:20px" align="center"><div style="max-width:${width}px"><a href="https://example.com"><img src="https://example.com/a.png" style="display:block;height:auto;border:0;width:100%" width="${width}" alt="Shop"></a></div></td></tr></table>`;
  const layouts = {
    "a narrow image block above copy": `<table width="600" align="center"><tr><td>${imageBlock("316.2")}<p>Shop the sale</p></td></tr></table>`,
    "image blocks in thirds": `<table width="600" align="center"><tr>${["171.667", "171.667", "171.667"].map((width) => `<td width="33.333333333333336%" style="vertical-align:top;width:33.333333333333336%">${imageBlock(width)}<p>Caption</p></td>`).join("")}</tr></table>`,
  };
  for (const [name, html] of Object.entries(layouts)) {
    it(`imports ${name} with whole-pixel widths`, () => {
      const { document } = importHtmlEmail({ html: `<body>${html}</body>` });
      const widths = Object.values(document)
        .filter((block) => block.type === "column")
        .map((block) => (block.properties as { width?: unknown }).width)
        .filter((width) => typeof width === "number");
      expect(widths.every((width) => Number.isInteger(width))).toBe(true);
    });
  }
});

describe("empty cells in shrink-to-fit tables", () => {
  /*
    Foundation-style emails pair every content cell with an empty expander
    cell inside a table that declares no width. A browser gives that empty
    cell no width, so it must not turn the content into a shrink-to-fit pair
    of columns whose copy never wraps (a paragraph once stretched the email
    to 1,577px).
  */
  const copy = "Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(4);
  const html = `<html><head><style>table.container { background: #fefefe; width: 580px; } th.large-12 { width: 564px; padding-left: 8px; padding-right: 8px; }</style></head><body>
    <table class="container"><tbody><tr><td>
      <table class="row"><tbody><tr><th class="large-12 columns"><table><tr>
        <th><h5>Welcome!</h5><p>${copy}</p></th>
        <th class="expander"></th>
      </tr></table></th></tr></tbody></table>
    </td></tr></tbody></table></body></html>`;

  it("leaves the empty cell out, so the copy beside it wraps", () => {
    const { document } = importHtmlEmail({ html });
    const columns = Object.values(document).filter((block) => block.type === "column");
    expect(columns.some((column) => (column.properties as { width?: unknown }).width === "fit")).toBe(false);
  });

  it("keeps an empty cell that declares a width, since it holds space", () => {
    const { document } = importHtmlEmail({
      html: `<body><table width="600"><tr><td><table><tr><td width="40"></td><td><p>Indented copy</p></td></tr></table></td></tr></table></body>`,
    });
    const shares = Object.values(document)
      .filter((block) => block.type === "column")
      .map((block) => (block.properties as { widthPercent?: unknown }).widthPercent);
    expect(shares).toEqual([6.7, 93.3]);
  });
});
