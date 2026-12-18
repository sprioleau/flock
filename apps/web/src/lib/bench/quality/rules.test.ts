import { describe, expect, test } from "vitest";

import {
  judgeEmailHtml,
  meetsQualityBar,
  QUALITY_BAR,
  scoreDefects,
} from "./judge";
import { readClaimedCount } from "./rules";
import { parseHtml } from "./html";
import { documentShape } from "./structure";
import { estimateScreens } from "./screens";
import {
  classifyTransitions,
  computeReferenceRanges,
  describeReference,
  formatReferenceRanges,
} from "./reference";
import { requiredImages } from "./rules";
import { computeVarietyReport } from "./variety";
import { isButtonLike, isSampleImage } from "./rules";
import type { Defect } from "./types";

/*
  One passing and one failing synthetic email per rule. goodEmail() is a clean
  baseline that trips nothing; each failing case changes one thing.
*/

const WORDS = Array.from({ length: 30 }, (_, index) => `word${index}`).join(
  " ",
);

const SANS = "font-family:Arial, Helvetica, sans-serif;";
const PHOTO_2 = `<img src="https://cdn.example.com/photo-2.jpg" alt="Beans in a bag" width="552"/>`;
const PHOTO_3 = `<img src="https://cdn.example.com/photo-3.jpg" alt="A pour over" width="552"/>`;
const LOGO = `<img src="https://cdn.example.com/brand-logo.png" alt="Example logo" width="140"/>`;
const BAND = "#1f3a5f";
const HERO_TINT = "#f4efe6";

function section(inner: string, background = "#ffffff"): string {
  return `<table width="100%" style="max-width:600px;width:100%;background-color:${background}"><tbody><tr><td style="padding:24px">${inner}</td></tr></tbody></table>`;
}

interface Options {
  readonly logo?: string;
  readonly image?: string;
  readonly otherImages?: readonly string[];
  readonly bandColor?: string;
  readonly heroColor?: string;
  readonly cta?: string;
  readonly footer?: string;
  readonly preheader?: string;
  readonly extraSection?: string;
  readonly sectionsAfterBand?: string;
  readonly bodyText?: string;
}

/*
  A clean email: a real logo, three distinct photos, a hero on a tinted band,
  a brand-colored band, five differently shaped sections and a sans serif
  body. It trips no rule.
*/
function goodEmail(options: Options = {}): string {
  const logo = options.logo ?? LOGO;
  const image =
    options.image ??
    `<img src="https://cdn.example.com/photo.jpg" alt="A cup of coffee" width="552"/>`;
  const others = options.otherImages ?? [PHOTO_2, PHOTO_3];
  const cta =
    options.cta ??
    `<a href="https://example.com/shop" style="background-color:#ffffff;color:#1f3a5f;padding:12px 24px;display:inline-block">Shop now</a>`;
  const footer =
    options.footer ??
    `<p style="font-size:12px;color:#333333;${SANS}">Example Co <a href="https://example.com/unsubscribe">Unsubscribe</a></p>`;
  const preheader =
    options.preheader ??
    `<div style="display:none;max-height:0">A short preview line for the inbox</div>`;
  return `<html><body style="background-color:#eeeeee">${preheader}
    ${section(logo)}
    ${section(`<h1 style="font-size:40px;color:#111111">A calm headline</h1><p style="font-size:16px;color:#333333;${SANS}">${options.bodyText ?? WORDS}</p>${image}`, options.heroColor ?? HERO_TINT)}
    ${section(`<h2 style="font-size:22px;color:#ffffff">Why it works</h2><p style="font-size:16px;color:#ffffff;${SANS}">${WORDS}</p>${others[0] ?? ""}${cta}`, options.bandColor ?? BAND)}
    ${options.sectionsAfterBand ?? ""}
    ${section(`<p style="font-size:16px;color:#333333;${SANS}">${WORDS}</p>${others[1] ?? ""}${options.extraSection ?? ""}`)}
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
    expect(result.meetsBar).toBe(true);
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
  test("the 280 x 80 logo placeholder is minor (no-logo charges it as a major)", () => {
    const result = judgeEmailHtml(
      goodEmail({
        extraSection: `<img src="https://placehold.co/280x80.png" alt="Brand logo" width="140"/>`,
      }),
    );
    const found = result.defects.find(
      (defect) => defect.rule === "placeholder-image",
    );
    expect(found?.severity).toBe("minor");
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

describe("image-poor", () => {
  test("passes with a picture for about every second band", () => {
    expect(rulesIn(goodEmail())).not.toContain("image-poor");
  });
  test("a text-only email is a blocker, even with a logo, a divider and a placeholder", () => {
    const html = goodEmail({
      image: `<img src="https://placehold.co/600x300.png" alt="Hero" width="552"/><img src="https://flockto.email/d/v1/wave-down-40-1-ffffff-1f3a5f.png" alt="" width="600"/>`,
      otherImages: [],
    });
    const found = judgeEmailHtml(html).defects.filter(
      (defect) => defect.rule === "image-poor",
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe("blocker");
  });
  test("one picture in a five-band email is a major, not a blocker", () => {
    const found = judgeEmailHtml(goodEmail({ otherImages: [] })).defects.find(
      (defect) => defect.rule === "image-poor",
    );
    expect(found?.severity).toBe("major");
  });
  test("the target grows with the length of the email", () => {
    const longer = goodEmail({
      sectionsAfterBand: `${section(`<h3>One</h3><p>${WORDS}</p>`, "#f4efe6")}${section(`<h3>Two</h3><p>${WORDS}</p>`)}${section(`<h3>Three</h3><p>${WORDS}</p>`, "#f4efe6")}`,
    });
    expect(rulesIn(longer)).toContain("image-poor");
  });
  test("a text-only email is charged once, not also by a second rule", () => {
    const html = goodEmail({ image: LOGO, otherImages: [] }).replace(
      /<img[^>]*photo[^>]*>/g,
      "",
    );
    expect(rulesIn(html).filter((rule) => rule === "image-poor")).toHaveLength(
      1,
    );
    expect(rulesIn(html)).not.toContain("no-real-image");
  });
});

describe("no-logo", () => {
  test("passes with a real logo in the header", () => {
    expect(rulesIn(goodEmail())).not.toContain("no-logo");
  });
  test("fails with only a text brand name in the header", () => {
    expect(
      rulesIn(goodEmail({ logo: `<p style="${SANS}">EXAMPLE CO</p>` })),
    ).toContain("no-logo");
  });
  test("a sample placeholder logo does not count", () => {
    expect(
      rulesIn(
        goodEmail({
          logo: `<img src="https://placehold.co/280x80.png" alt="Example logo" width="140"/>`,
        }),
      ),
    ).toContain("no-logo");
  });
  test("a logo far down the email is not a header logo", () => {
    const html = goodEmail({ logo: `<p style="${SANS}">EXAMPLE CO</p>` });
    expect(
      rulesIn(html.replace("Unsubscribe</a>", `Unsubscribe</a>${LOGO}`)),
    ).toContain("no-logo");
  });
});

describe("duplicate-images", () => {
  test("passes when every photo is different", () => {
    expect(rulesIn(goodEmail())).not.toContain("duplicate-images");
  });
  test("fails when the same url is used twice", () => {
    expect(rulesIn(goodEmail({ otherImages: [PHOTO_2, PHOTO_2] }))).toContain(
      "duplicate-images",
    );
  });
  test("fails when two crops come from the same stored photo", () => {
    const crop = (width: number) => {
      const payload = Buffer.from(
        JSON.stringify({
          v: 1,
          s: "https://store.example.com/api/storage/abc",
          w: width,
        }),
      ).toString("base64url");
      return `<img src="https://flockto.email/i/${payload}/signaturesignaturesig" alt="Beans" width="552"/>`;
    };
    expect(
      rulesIn(goodEmail({ otherImages: [crop(600), crop(1200)] })),
    ).toContain("duplicate-images");
  });
  test("logos and placeholders are not duplicates", () => {
    expect(rulesIn(goodEmail({ extraSection: LOGO }))).not.toContain(
      "duplicate-images",
    );
  });
});

describe("divider-sandwich", () => {
  const wave = section(
    `<img src="https://flockto.email/d/v1/wave-down-40-1-ffffff-1f3a5f.png" alt="" width="600"/>`,
    BAND,
  );
  const hr = `<hr style="border:none;border-top:1px solid #dddddd;margin:0"/>`;
  test("passes with a shape divider between content bands", () => {
    expect(rulesIn(goodEmail({ sectionsAfterBand: wave }))).not.toContain(
      "divider-sandwich",
    );
  });
  test("fails with a plain divider line right above the shape", () => {
    const above = section(`<p style="${SANS}">Text</p>${hr}`);
    expect(
      rulesIn(goodEmail({ sectionsAfterBand: `${above}${wave}` })),
    ).toContain("divider-sandwich");
  });
  test("fails with a plain divider line right below the shape", () => {
    const below = section(`${hr}<p style="${SANS}">Text</p>`);
    expect(
      rulesIn(goodEmail({ sectionsAfterBand: `${wave}${below}` })),
    ).toContain("divider-sandwich");
  });
  test("a straight seam is not a decorative divider", () => {
    const straight = wave.replace("wave-down-40", "straight-down-8");
    const below = section(`${hr}<p style="${SANS}">Text</p>`);
    expect(
      rulesIn(goodEmail({ sectionsAfterBand: `${straight}${below}` })),
    ).not.toContain("divider-sandwich");
  });
});

describe("uneven-grid", () => {
  const cell = (padding: string, image: string) =>
    `<table width="100%"><tbody><tr><td data-id="__react-email-column" style="${padding}">${image}</td></tr></tbody></table>`;
  const photo = (id: number, ratio: number) =>
    `<img src="https://cdn.example.com/grid-${id}.jpg" alt="Grid ${id}" style="aspect-ratio:${ratio};display:block;max-width:100%"/>`;
  const grid = ({
    rowGap,
    ratioRight,
  }: {
    rowGap: number;
    ratioRight: number;
  }) =>
    `<table width="100%"><tbody><tr>
      <td data-id="__react-email-column" style="width:50%;padding-right:12px;padding-left:0px">
        ${cell(`padding-bottom:${rowGap}px;padding-top:0px`, photo(1, 1))}
        ${cell("padding-bottom:0px;padding-top:0px", photo(2, 1))}
      </td>
      <td data-id="__react-email-column" style="width:50%;padding-left:12px;padding-right:0px">
        ${cell(`padding-bottom:${rowGap}px;padding-top:0px`, photo(3, ratioRight))}
        ${cell("padding-bottom:0px;padding-top:0px", photo(4, ratioRight))}
      </td></tr></tbody></table>`;
  test("passes when column gap, row gap and heights agree", () => {
    expect(
      rulesIn(goodEmail({ extraSection: grid({ rowGap: 24, ratioRight: 1 }) })),
    ).not.toContain("uneven-grid");
  });
  test("fails when the row gap differs from the column gap", () => {
    expect(
      rulesIn(goodEmail({ extraSection: grid({ rowGap: 12, ratioRight: 1 }) })),
    ).toContain("uneven-grid");
  });
  test("fails when a column is shorter than its neighbour", () => {
    expect(
      rulesIn(goodEmail({ extraSection: grid({ rowGap: 24, ratioRight: 2 }) })),
    ).toContain("uneven-grid");
  });
  test("an image next to text is not a grid", () => {
    const split = `<table width="100%"><tbody><tr><td data-id="__react-email-column" style="width:50%;padding-right:12px">${photo(5, 1)}</td><td data-id="__react-email-column" style="width:50%;padding-left:40px"><p style="${SANS}">Words</p></td></tr></tbody></table>`;
    expect(rulesIn(goodEmail({ extraSection: split }))).not.toContain(
      "uneven-grid",
    );
  });
});

describe("flat-color", () => {
  test("passes when a section uses a brand band", () => {
    expect(rulesIn(goodEmail())).not.toContain("flat-color");
  });
  test("fails when every section shares one background", () => {
    expect(rulesIn(goodEmail({ bandColor: "#ffffff", heroColor: "#ffffff" }))).toContain(
      "flat-color",
    );
  });
  test("a barely different shade is not a color band", () => {
    expect(rulesIn(goodEmail({ bandColor: "#fafafa", heroColor: "#ffffff" }))).toContain(
      "flat-color",
    );
  });
});

describe("serif-body", () => {
  test("passes with a sans serif body", () => {
    expect(rulesIn(goodEmail())).not.toContain("serif-body");
  });
  test("a serif heading over a sans body passes", () => {
    const html = goodEmail().replace(
      '<h1 style="',
      `<h1 style="font-family:Georgia, 'Times New Roman', serif;`,
    );
    expect(rulesIn(html)).not.toContain("serif-body");
  });
  test("fails when the body copy is serif, as a minor", () => {
    const html = goodEmail().replaceAll(
      SANS,
      "font-family:Georgia, 'Times New Roman', serif;",
    );
    const found = judgeEmailHtml(html).defects.find(
      (defect) => defect.rule === "serif-body",
    );
    expect(found?.severity).toBe("minor");
  });
});

describe("low-variety", () => {
  test("passes with several different section shapes", () => {
    expect(rulesIn(goodEmail())).not.toContain("low-variety");
  });
  test("fails when the same shape repeats back to back", () => {
    const repeat = section(`<p style="${SANS}">${WORDS}</p>`);
    expect(
      rulesIn(goodEmail({ sectionsAfterBand: `${repeat}${repeat}` })),
    ).toContain("low-variety");
  });
  test("fails with fewer than four distinct shapes", () => {
    const only = (inner: string) => section(inner);
    const html = `<html><body>${only(`<p style="${SANS}">${WORDS}</p>`)}${only(`<p style="${SANS}">${WORDS}</p>`)}${only(`<p style="${SANS}">${WORDS}</p>`)}</body></html>`;
    expect(rulesIn(html)).toContain("low-variety");
  });
  test("derives a signature per section and finds the hero", () => {
    const shape = documentShape(parseHtml(goodEmail()), {
      isSample: isSampleImage,
      isButtonLike,
    });
    expect(shape.keys).toEqual([
      "1col.noimg.nobtn.nohead.base",
      "1col.img.nobtn.head.color",
      "1col.img.btn.head.color",
      "1col.img.nobtn.nohead.base",
      "1col.noimg.nobtn.nohead.base",
    ]);
    expect(shape.heroIndex).toBe(1);
  });
});

describe("variety report", () => {
  const inputs = [
    {
      name: "a",
      heroSignature: "h1",
      sectionSignatures: ["s1", "s2", "divider"],
    },
    { name: "b", heroSignature: "h1", sectionSignatures: ["s1", "s3"] },
    { name: "c", heroSignature: "h2", sectionSignatures: ["s1"] },
  ];
  test("counts hero and section shapes and the top hero share", () => {
    const report = computeVarietyReport(inputs);
    expect(report.heroes[0]).toMatchObject({ signature: "h1", count: 2 });
    expect(report.topHeroShare).toBeCloseTo(2 / 3);
    expect(report.sections[0]).toMatchObject({ signature: "s1", count: 3 });
    expect(report.distinctSections).toBe(3);
  });
  test("an empty set reports zero", () => {
    expect(computeVarietyReport([]).topHeroShare).toBe(0);
  });
});

describe("meets the bar", () => {
  const defect = (severity: Defect["severity"]): Defect => ({
    rule: "r",
    severity,
    message: "m",
    locator: "l",
  });
  test("a blocker fails the bar even with a high score", () => {
    expect(meetsQualityBar([defect("blocker")], 100)).toBe(false);
  });
  test("a score under the threshold fails without any blocker", () => {
    expect(meetsQualityBar([], QUALITY_BAR.minScore - 1)).toBe(false);
  });
  test("no blocker and a score at the threshold passes", () => {
    expect(meetsQualityBar([defect("major")], QUALITY_BAR.minScore)).toBe(true);
  });
  test("a text-only email never meets the bar", () => {
    expect(
      judgeEmailHtml(
        goodEmail({ image: LOGO, otherImages: [] }).replace(
          /<img[^>]*photo[^>]*>/g,
          "",
        ),
      ).meetsBar,
    ).toBe(false);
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

/*
  A long email: the clean one plus four long paragraphs, so it runs well past
  2.5 screens by the estimate in screens.ts.
*/
const LONG_PARAGRAPHS = Array.from(
  { length: 4 },
  () =>
    `<p style="font-size:16px;color:#333333;${SANS}">${Array.from({ length: 10 }, () => WORDS).join(" ")}</p>`,
).join("");
const MANY_PHOTOS = Array.from(
  { length: 12 },
  (_, index) =>
    `<img src="https://cdn.example.com/extra-${index}.jpg" alt="Extra ${index}" width="552"/>`,
);

function longEmail(
  options: Options & { readonly extraPhotos?: number } = {},
): string {
  const extras = MANY_PHOTOS.slice(0, options.extraPhotos ?? 0).join("");
  return goodEmail({
    ...options,
    sectionsAfterBand: `${section(LONG_PARAGRAPHS)}${extras.length > 0 ? section(extras) : ""}${options.sectionsAfterBand ?? ""}`,
  });
}

describe("screens estimate", () => {
  test("a short email is under 2.5 screens and a long one is over", () => {
    expect(estimateScreens(parseHtml(goodEmail()))).toBeLessThan(2.5);
    expect(estimateScreens(parseHtml(longEmail()))).toBeGreaterThan(2.5);
  });
  test("side-by-side columns do not add their heights", () => {
    const column = (src: string) =>
      `<td data-id="__react-email-column"><img src="${src}" alt="x" width="276" height="200"/></td>`;
    const row = `<table><tbody><tr>${column("https://cdn.example.com/a.jpg")}${column("https://cdn.example.com/b.jpg")}</tr></tbody></table>`;
    const one = `<table><tbody><tr>${column("https://cdn.example.com/a.jpg")}</tr></tbody></table>`;
    const wide = estimateScreens(parseHtml(section(row)));
    const single = estimateScreens(parseHtml(section(one)));
    expect(wide).toBeCloseTo(single, 1);
  });
  test("the image target scales with length and floors at three past 2.5 screens", () => {
    expect(requiredImages(0.5)).toBe(1);
    expect(requiredImages(1)).toBe(2);
    expect(requiredImages(1.8)).toBe(3);
    expect(requiredImages(2.6)).toBe(4);
    expect(requiredImages(4)).toBe(6);
    expect(requiredImages(2.5)).toBe(4);
  });
});

describe("image-poor scales with rendered length", () => {
  test("three photos pass in a short email", () => {
    expect(rulesIn(goodEmail())).not.toContain("image-poor");
  });
  test("three photos are too few for a long email", () => {
    const found = judgeEmailHtml(longEmail()).defects.find(
      (defect) => defect.rule === "image-poor",
    );
    expect(found?.severity).toBe("major");
  });
  test("a long email with about two images per screen passes", () => {
    expect(rulesIn(longEmail({ extraPhotos: 12 }))).not.toContain("image-poor");
  });
  test("text-only stays a blocker however long", () => {
    const found = judgeEmailHtml(
      longEmail({ image: LOGO, otherImages: [] }).replace(
        /<img[^>]*photo[^>]*>/g,
        "",
      ),
    ).defects.find((defect) => defect.rule === "image-poor");
    expect(found?.severity).toBe("blocker");
  });
});

describe("serif-body with a named brand face", () => {
  const brandSerif = "font-family:'Playfair Display', Georgia, serif;";
  test("a named serif face first is a deliberate brand choice and passes", () => {
    const html = goodEmail().replaceAll(SANS, brandSerif);
    expect(rulesIn(html)).not.toContain("serif-body");
  });
  test("a generic Georgia stack with no brand face still fails", () => {
    const html = goodEmail().replaceAll(SANS, "font-family:Georgia, serif;");
    expect(rulesIn(html)).toContain("serif-body");
  });
  test("Times New Roman first is also the generic fallback", () => {
    const html = goodEmail().replaceAll(
      SANS,
      "font-family:'Times New Roman', Times, serif;",
    );
    expect(rulesIn(html)).toContain("serif-body");
  });
});

describe("no-image-shape", () => {
  const rounded = (img: string, radius = "50%") =>
    img.replace(' width="552"', ` width="552" style="border-radius:${radius}"`);
  test("passes for a short email of hard rectangles", () => {
    expect(rulesIn(goodEmail())).not.toContain("no-image-shape");
  });
  test("fails, as a minor, for a long image-led email of hard rectangles", () => {
    const html = longEmail({ extraPhotos: 6 });
    const found = judgeEmailHtml(html).defects.find(
      (defect) => defect.rule === "no-image-shape",
    );
    expect(found?.severity).toBe("minor");
  });
  test("passes when one image is a circle", () => {
    const html = longEmail({
      otherImages: [rounded(PHOTO_2), PHOTO_3],
      extraPhotos: 6,
    });
    expect(rulesIn(html)).not.toContain("no-image-shape");
  });
  test("passes with a plain corner radius or an arch radius", () => {
    expect(
      rulesIn(
        longEmail({
          otherImages: [rounded(PHOTO_2, "12px"), PHOTO_3],
          extraPhotos: 6,
        }),
      ),
    ).not.toContain("no-image-shape");
    expect(
      rulesIn(
        longEmail({
          otherImages: [rounded(PHOTO_2, "276px 276px 0px 0px"), PHOTO_3],
          extraPhotos: 6,
        }),
      ),
    ).not.toContain("no-image-shape");
  });
  test("passes when the radius sits on the image's cell", () => {
    const html = longEmail({
      extraPhotos: 6,
      sectionsAfterBand: `<table style="max-width:600px"><tbody><tr><td style="border-radius:16px">${MANY_PHOTOS[0]?.replace("extra-0", "extra-cell")}</td></tr></tbody></table>`,
    });
    expect(rulesIn(html)).not.toContain("no-image-shape");
  });
  test("a zero radius is not a shape", () => {
    const html = longEmail({
      otherImages: [rounded(PHOTO_2, "0px"), PHOTO_3],
      extraPhotos: 6,
    });
    expect(rulesIn(html)).toContain("no-image-shape");
  });
});

describe("stacked-dividers", () => {
  const hr = `<hr style="border:none;border-top:1px solid #dddddd;margin:0"/>`;
  const wave = section(
    `<img src="https://flockto.email/d/v1/wave-down-40-1-ffffff-1f3a5f.png" alt="" width="600"/>`,
    BAND,
  );
  test("passes with one rule between content bands", () => {
    expect(
      rulesIn(goodEmail({ sectionsAfterBand: section(hr) })),
    ).not.toContain("stacked-dividers");
  });
  test("fails, as a major, with two rules and only spacing between them", () => {
    const stacked = `${section(hr)}<div style="height:24px"></div>${section(hr)}`;
    const found = judgeEmailHtml(
      goodEmail({ sectionsAfterBand: stacked }),
    ).defects.find((defect) => defect.rule === "stacked-dividers");
    expect(found?.severity).toBe("major");
  });
  test("fails when both rules sit in one section", () => {
    expect(
      rulesIn(goodEmail({ sectionsAfterBand: section(`${hr}${hr}`) })),
    ).toContain("stacked-dividers");
  });
  test("passes for a composed stack with an ornament between the rules", () => {
    const composed = section(
      `${hr}<p style="${SANS}text-align:center">* * *</p>${hr}`,
    );
    expect(rulesIn(goodEmail({ sectionsAfterBand: composed }))).not.toContain(
      "stacked-dividers",
    );
  });
  test("passes with a shape divider between two rules", () => {
    expect(
      rulesIn(
        goodEmail({ sectionsAfterBand: `${section(hr)}${wave}${section(hr)}` }),
      ),
    ).not.toContain("stacked-dividers");
  });
});

describe("flat-color counts a color change as a transition", () => {
  test("a band color change between adjacent sections passes with no shaped divider", () => {
    const html = goodEmail();
    expect(html).not.toMatch(/\/d\/v1\//);
    expect(rulesIn(html)).not.toContain("flat-color");
  });
  test("a full-bleed wrapper color change counts too", () => {
    const wrapped = (color: string, inner: string) =>
      `<table style="width:100%;background-color:${color}"><tbody><tr><td>${inner}</td></tr></tbody></table>`;
    const plain = (inner: string) =>
      `<table style="max-width:600px;width:100%"><tbody><tr><td style="padding:24px">${inner}</td></tr></tbody></table>`;
    const html = `<html><body>${wrapped("#ffffff", plain("<p>one</p>"))}${wrapped("#1f3a5f", plain("<p>two</p>"))}</body></html>`;
    expect(rulesIn(html)).not.toContain("flat-color");
    const same = `<html><body>${wrapped("#ffffff", plain("<p>one</p>"))}${wrapped("#ffffff", plain("<p>two</p>"))}</body></html>`;
    expect(rulesIn(same)).toContain("flat-color");
  });
});

describe("reference ranges", () => {
  const hr = `<hr style="border:none;border-top:1px solid #dddddd;margin:0"/>`;
  const wave = section(
    `<img src="https://flockto.email/d/v1/wave-down-40-1-ffffff-1f3a5f.png" alt="" width="600"/>`,
    BAND,
  );
  test("classifies rule, color and shaped transitions", () => {
    const rule = parseHtml(
      goodEmail({ bandColor: "#ffffff" }).replace("</body>", "</body>"),
    );
    expect(classifyTransitions(rule).every((kind) => kind !== "shaped")).toBe(
      true,
    );
    const color = classifyTransitions(parseHtml(goodEmail()));
    expect(color).toContain("color");
    const shaped = classifyTransitions(
      parseHtml(
        goodEmail({ sectionsAfterBand: `${wave}${section("<p>x</p>")}` }),
      ),
    );
    expect(shaped).toContain("shaped");
    const ruled = classifyTransitions(
      parseHtml(
        goodEmail({
          sectionsAfterBand: `${section(hr)}${section("<p>x</p>")}`,
        }),
      ),
    );
    expect(ruled).toContain("rule");
  });
  test("summarises a set against the audit", () => {
    const set = [goodEmail(), longEmail()].map(describeReference);
    const ranges = computeReferenceRanges(set);
    expect(ranges.documents).toBe(2);
    expect(ranges.sansShare).toBe(1);
    expect(ranges.shapedImageShare).toBe(0);
    const report = formatReferenceRanges(ranges);
    expect(report).toContain("## Reference ranges");
    expect(report).toContain("89%");
    expect(report).toContain("34%");
  });
});
