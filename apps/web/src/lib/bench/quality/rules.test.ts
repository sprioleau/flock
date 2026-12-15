import { describe, expect, test } from "vitest";

import { judgeEmailHtml, scoreDefects } from "./judge";
import { readClaimedCount } from "./rules";
import type { Defect } from "./types";

/*
  One passing and one failing synthetic email per rule. goodEmail() is a clean
  baseline that trips nothing; each failing case changes one thing.
*/

const WORDS = Array.from({ length: 30 }, (_, index) => `word${index}`).join(
  " ",
);

function section(inner: string, background = "#ffffff"): string {
  return `<table width="100%" style="max-width:600px;width:100%;background-color:${background}"><tbody><tr><td style="padding:24px">${inner}</td></tr></tbody></table>`;
}

interface Options {
  readonly image?: string;
  readonly cta?: string;
  readonly footer?: string;
  readonly preheader?: string;
  readonly extraSection?: string;
  readonly bodyText?: string;
}

function goodEmail(options: Options = {}): string {
  const image =
    options.image ??
    `<img src="https://cdn.example.com/photo.jpg" alt="A cup of coffee" width="552"/>`;
  const cta =
    options.cta ??
    `<a href="https://example.com/shop" style="background-color:#111111;color:#ffffff;padding:12px 24px;display:inline-block">Shop now</a>`;
  const footer =
    options.footer ??
    `<p style="font-size:12px;color:#333333">Example Co <a href="https://example.com/unsubscribe">Unsubscribe</a></p>`;
  const preheader =
    options.preheader ??
    `<div style="display:none;max-height:0">A short preview line for the inbox</div>`;
  return `<html><body style="background-color:#eeeeee">${preheader}
    ${section(`<h1 style="font-size:28px;color:#111111">A calm headline</h1><p style="font-size:16px;color:#333333">${options.bodyText ?? WORDS}</p>`)}
    ${section(image)}
    ${section(`<h2 style="font-size:22px;color:#111111">Why it works</h2><p style="font-size:16px;color:#333333">${WORDS}</p>${cta}`)}
    ${section(`<p style="font-size:16px;color:#333333">${WORDS}</p>${options.extraSection ?? ""}`)}
    ${section(footer)}
  </body></html>`;
}

function rulesIn(html: string): string[] {
  return judgeEmailHtml(html).defects.map((defect) => defect.rule);
}

describe("baseline", () => {
  test("a clean email has no defects and scores 100", () => {
    const result = judgeEmailHtml(goodEmail());
    expect(result.defects).toEqual([]);
    expect(result.score).toBe(100);
  });
});

describe("placeholder-image", () => {
  test("passes with a real image", () => {
    expect(rulesIn(goodEmail())).not.toContain("placeholder-image");
  });
  test("a grey hero placeholder is a blocker", () => {
    const result = judgeEmailHtml(
      goodEmail({
        image: `<img src="https://placehold.co/600x300.png" alt="Hero" width="552"/>`,
      }),
    );
    const found = result.defects.find(
      (defect) => defect.rule === "placeholder-image",
    );
    expect(found?.severity).toBe("blocker");
  });
  test("the 280 x 80 logo placeholder is major", () => {
    const result = judgeEmailHtml(
      goodEmail({
        extraSection: `<img src="https://placehold.co/280x80.png" alt="Brand logo" width="140"/>`,
      }),
    );
    const found = result.defects.find(
      (defect) => defect.rule === "placeholder-image",
    );
    expect(found?.severity).toBe("major");
  });
});

describe("no-real-image", () => {
  test("passes with a real image", () => {
    expect(rulesIn(goodEmail())).not.toContain("no-real-image");
  });
  test("fails for a text-only email, even with a logo and a placeholder", () => {
    const html = goodEmail({
      image: `<img src="https://placehold.co/280x80.png" alt="Brand logo" width="140"/>`,
    });
    expect(rulesIn(html)).toContain("no-real-image");
  });
});

describe("too-short", () => {
  test("passes at a normal length", () => {
    expect(rulesIn(goodEmail())).not.toContain("too-short");
  });
  test("fails with a low word count", () => {
    expect(
      rulesIn(goodEmail({ bodyText: "Hi" }).replaceAll(WORDS, "short")),
    ).toContain("too-short");
  });
  test("fails with few sections", () => {
    const html = `<html><body>${section(`<p>${WORDS} ${WORDS} ${WORDS}</p><a href="https://example.com/u">Unsubscribe</a>`)}</body></html>`;
    expect(rulesIn(html)).toContain("too-short");
  });
});

describe("empty-section", () => {
  test("passes when every section has content", () => {
    expect(rulesIn(goodEmail())).not.toContain("empty-section");
  });
  test("fails for a band with only a divider and a spacer", () => {
    const empty = `<hr style="border-top:1px solid #dddddd"/><div style="height:8px">&nbsp;</div>`;
    const html = goodEmail().replace("</body>", `${section(empty)}</body>`);
    expect(rulesIn(html)).toContain("empty-section");
  });
});

describe("text-on-image-no-scrim", () => {
  const overlay = (scrim: string) =>
    section(
      `<table width="100%" style="background-image:url('https://cdn.example.com/hero.jpg')"><tbody><tr><td style="${scrim}padding:48px"><h2 style="color:#ffffff;font-size:28px">Big sale</h2></td></tr></tbody></table>`,
    );
  test("passes with a semi-transparent overlay", () => {
    const html = goodEmail().replace(
      "</body>",
      `${overlay("background-color:rgba(0,0,0,0.55);")}</body>`,
    );
    expect(rulesIn(html)).not.toContain("text-on-image-no-scrim");
  });
  test("fails with text directly on the image", () => {
    const html = goodEmail().replace("</body>", `${overlay("")}</body>`);
    expect(rulesIn(html)).toContain("text-on-image-no-scrim");
  });
});

describe("count-mismatch", () => {
  const picks = (count: number) =>
    `<h2>Six picks for you</h2>${Array.from({ length: count }, (_, index) => `<h3>Pick ${index}</h3><p>${WORDS}</p>`).join("")}`;
  test("passes when the number matches", () => {
    expect(rulesIn(goodEmail({ extraSection: picks(6) }))).not.toContain(
      "count-mismatch",
    );
  });
  test("fails when a number word disagrees with the items", () => {
    expect(rulesIn(goodEmail({ extraSection: picks(5) }))).toContain(
      "count-mismatch",
    );
  });
  test("fails when a digit disagrees with a list", () => {
    const list = `<h2>3 reasons to switch</h2><ul><li>One</li><li>Two</li></ul>`;
    expect(rulesIn(goodEmail({ extraSection: list }))).toContain(
      "count-mismatch",
    );
  });
  test("reads number words and digits", () => {
    expect(readClaimedCount("Six picks for six kinds")).toBe(6);
    expect(readClaimedCount("Top 10 reasons")).toBe(10);
    expect(readClaimedCount("Our story")).toBeNull();
  });
});

describe("image-missing-alt", () => {
  test("passes with alt text", () => {
    expect(rulesIn(goodEmail())).not.toContain("image-missing-alt");
  });
  test("fails without alt", () => {
    expect(
      rulesIn(
        goodEmail({
          image: `<img src="https://cdn.example.com/photo.jpg" width="552"/>`,
        }),
      ),
    ).toContain("image-missing-alt");
  });
});

describe("bad-link", () => {
  test("passes with real hrefs", () => {
    expect(rulesIn(goodEmail())).not.toContain("bad-link");
  });
  test("fails for an empty href", () => {
    expect(
      rulesIn(goodEmail({ extraSection: `<a href="">Read more</a>` })),
    ).toContain("bad-link");
  });
  test("fails for a # href", () => {
    expect(
      rulesIn(goodEmail({ extraSection: `<a href="#">Read more</a>` })),
    ).toContain("bad-link");
  });
});

describe("no-cta", () => {
  test("passes with a button", () => {
    expect(rulesIn(goodEmail())).not.toContain("no-cta");
  });
  test("fails with only plain text links", () => {
    expect(
      rulesIn(
        goodEmail({ cta: `<a href="https://example.com/shop">Shop now</a>` }),
      ),
    ).toContain("no-cta");
  });
});

describe("low-contrast", () => {
  test("passes with dark text on white", () => {
    expect(rulesIn(goodEmail())).not.toContain("low-contrast");
  });
  test("fails with light grey body text on white", () => {
    const html = goodEmail({
      extraSection: `<p style="font-size:16px;color:#bbbbbb">Hard to read body copy that is long enough to count.</p>`,
    });
    expect(rulesIn(html)).toContain("low-contrast");
  });
  test("large text only needs 3:1", () => {
    const html = goodEmail({
      extraSection: `<h2 style="font-size:32px;color:#888888">Large heading</h2>`,
    });
    expect(rulesIn(html)).not.toContain("low-contrast");
  });
});

describe("small-font", () => {
  test("passes at 16px with a small footer", () => {
    expect(rulesIn(goodEmail())).not.toContain("small-font");
  });
  test("fails when most body copy is under 13px", () => {
    const html = goodEmail().replaceAll("font-size:16px", "font-size:11px");
    expect(rulesIn(html)).toContain("small-font");
  });
});

describe("no-unsubscribe", () => {
  test("passes with an unsubscribe link", () => {
    expect(rulesIn(goodEmail())).not.toContain("no-unsubscribe");
  });
  test("accepts a merge-tag unsubscribe", () => {
    expect(
      rulesIn(
        goodEmail({
          footer: `<p style="font-size:12px;color:#333333"><a href="*|UNSUB|*">Opt out</a></p>`,
        }),
      ),
    ).not.toContain("no-unsubscribe");
  });
  test("fails without one", () => {
    expect(
      rulesIn(
        goodEmail({
          footer: `<p style="font-size:12px;color:#333333">Example Co</p>`,
        }),
      ),
    ).toContain("no-unsubscribe");
  });
});

describe("no-preheader", () => {
  test("passes with hidden preheader text", () => {
    expect(rulesIn(goodEmail())).not.toContain("no-preheader");
  });
  test("fails without one", () => {
    expect(rulesIn(goodEmail({ preheader: "" }))).toContain("no-preheader");
  });
});

describe("html-too-large", () => {
  test("passes for a small email", () => {
    expect(rulesIn(goodEmail())).not.toContain("html-too-large");
  });
  test("fails past 102 KB", () => {
    expect(
      rulesIn(
        goodEmail().replace(
          "</body>",
          `<!-- ${"x".repeat(105 * 1024)} --></body>`,
        ),
      ),
    ).toContain("html-too-large");
  });
});

describe("scoring", () => {
  const defect = (severity: Defect["severity"]): Defect => ({
    rule: "r",
    severity,
    message: "m",
    locator: "l",
  });
  test("weights blockers 25 major 10 minor 3", () => {
    expect(
      scoreDefects([defect("blocker"), defect("major"), defect("minor")]),
    ).toBe(100 - 25 - 10 - 3);
  });
  test("floors at zero", () => {
    expect(
      scoreDefects(Array.from({ length: 10 }, () => defect("blocker"))),
    ).toBe(0);
  });
});
