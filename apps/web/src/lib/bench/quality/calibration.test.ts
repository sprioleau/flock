import { describe, expect, test } from "vitest";

import {
  judgePair,
  summarizeAgreement,
  type OwnerLabel,
} from "./agreement";
import { parseHtml } from "./html";
import { judgeEmailHtml } from "./judge";
import { classifyBorderRadius } from "./layout";
import { countRealImages } from "./rules";
import { computeVarietyReport, type VarietyInput } from "./variety";

/*
  The rules added in calibration round 2, from the owner's notes on batch 02.
  Fixtures copy the renderer's markup: a section is a 600px table whose cell
  holds one table per block, and side-by-side columns are
  data-id="__react-email-column" cells.
*/

const BODY = "font-size:16px;line-height:24px;font-family:Arial, sans-serif;";

function section(inner: string, background = "#ffffff"): string {
  return `<table width="100%" style="max-width:600px;width:100%;background-color:${background}"><tbody><tr style="width:100%"><td style="padding-top:24px;padding-bottom:0px;padding-left:24px;padding-right:24px">${inner}</td></tr></tbody></table>`;
}

function block(inner: string, paddingBottom = 24): string {
  return `<table width="100%"><tbody><tr><td data-id="__react-email-column" style="padding-top:0px;padding-bottom:${paddingBottom}px">${inner}</td></tr></tbody></table>`;
}

function columns(
  cells: readonly { width: number; inner: string }[],
): string {
  return `<table width="100%"><tbody><tr>${cells
    .map(
      (cell) =>
        `<td data-id="__react-email-column" style="width:${cell.width}%;vertical-align:middle">${cell.inner}</td>`,
    )
    .join("")}</tr></tbody></table>`;
}

function photo(
  name: string,
  { radius = "", width = "" }: { radius?: string; width?: string } = {},
): string {
  const style = `display:block;max-width:100%;aspect-ratio:1.3333${radius === "" ? "" : `;border-radius:${radius}`}`;
  return `<img src="https://cdn.example.com/${name}.jpg" alt="${name}" style="${style}"${width === "" ? "" : ` width="${width}"`}/>`;
}

function text(words: string, align = "left"): string {
  return `<p style="${BODY}text-align:${align}">${words}</p>`;
}

function heading(
  words: string,
  { level = 3, size = 20 }: { level?: number; size?: number } = {},
): string {
  return `<h${level} style="font-size:${size}px;text-align:left">${words}</h${level}>`;
}

const HEADER = section(
  block(
    `<img src="https://cdn.example.com/brand-logo.png" alt="Example logo" width="140"/>`,
  ),
);
const FOOTER = section(
  block(
    `<p style="${BODY}text-align:center"><a href="https://example.com/unsubscribe">Unsubscribe</a></p>`,
  ),
);
const SHORT = "Fresh from small farms.";
const LONG = Array.from({ length: 70 }, (_, index) => `word${index}`).join(" ");

function email(...sections: string[]): string {
  return `<html><body>${HEADER}${sections.join("")}${FOOTER}</body></html>`;
}

function imageRow(
  index: number,
  { copy, radius = "" }: { copy: string; radius?: string },
): string {
  const picture = {
    width: 45,
    inner: block(photo(`row-${index}`, { radius }), 0),
  };
  const words = {
    width: 55,
    inner: block(`${heading(`Item ${index}`)}${text(copy)}`, 0),
  };
  return columns(index % 2 === 0 ? [picture, words] : [words, picture]);
}

function rulesIn(html: string): string[] {
  return judgeEmailHtml(html).defects.map((found) => found.rule);
}

describe("classifyBorderRadius", () => {
  test("reads each renderer shape from its corner radii", () => {
    expect(classifyBorderRadius("71px 0px 71px 0px")).toBe("leaf");
    expect(classifyBorderRadius("0px 71px 0px 71px")).toBe("leaf");
    expect(classifyBorderRadius("80px 80px 0px 0px")).toBe("arch");
    expect(classifyBorderRadius("0px 8px 120px 120px")).toBe("arch");
    expect(classifyBorderRadius("100px 0px 0px 0px")).toBe("tab");
    expect(classifyBorderRadius("0px 100px 100px 100px")).toBe("drop");
    expect(classifyBorderRadius("50%")).toBe("circle");
    expect(classifyBorderRadius("9999px")).toBe("pill");
  });
  test("a uniform or small radius is a rounded rectangle, not a mask", () => {
    expect(classifyBorderRadius("12px")).toBeNull();
    expect(classifyBorderRadius("36px")).toBeNull();
    expect(classifyBorderRadius("8px 8px 0px 0px")).toBeNull();
  });
});

describe("mask-overuse", () => {
  test("the same leaf cut on three stacked rows is flagged", () => {
    const html = email(
      section(
        [1, 2, 3].map((index) => imageRow(index, { copy: LONG, radius: "71px 0px 71px 0px" })).join(""),
      ),
    );
    expect(rulesIn(html)).toContain("mask-overuse");
  });
  test("three arches in one grid row are one treatment", () => {
    const grid = columns(
      [1, 2, 3].map((index) => ({
        width: 33,
        inner: block(`${photo(`tile-${index}`, { radius: "80px 80px 0px 0px" })}${text(SHORT)}`),
      })),
    );
    expect(rulesIn(email(section(grid)))).not.toContain("mask-overuse");
  });
  /*
    Batch 04: circle-list stacks a small circle beside each item's copy.
    The circles run down one side of one section like a grid's tiles run
    across a row, so the list is one treatment, not three.
  */
  test("a stacked list of circle thumbnails in one section is one place", () => {
    const list = [1, 2, 3]
      .map((index) =>
        columns([
          { width: 28, inner: block(photo(`thumb-${index}`, { radius: "50%" }), 0) },
          { width: 72, inner: block(`${heading(`Item ${index}`)}${text(SHORT)}`, 0) },
        ]),
      )
      .join("");
    expect(rulesIn(email(section(list)))).not.toContain("mask-overuse");
  });
  test("the same circle thumbnails in three sections are still flagged", () => {
    const thumb = (index: number) =>
      section(
        columns([
          { width: 28, inner: block(photo(`thumb-${index}`, { radius: "50%" }), 0) },
          { width: 72, inner: block(`${heading(`Item ${index}`)}${text(SHORT)}`, 0) },
        ]),
      );
    expect(rulesIn(email(thumb(1), thumb(2), thumb(3)))).toContain("mask-overuse");
  });
  test("an arch in two places is moderation, not overuse", () => {
    const html = email(
      section(block(photo("hero", { radius: "200px 200px 0px 0px" }))),
      section(imageRow(2, { copy: LONG, radius: "80px 80px 0px 0px" })),
    );
    expect(rulesIn(html)).not.toContain("mask-overuse");
  });
});

describe("sparse-text-rows", () => {
  test("picture rows with a one-line caption are flagged", () => {
    const html = email(
      section([1, 2, 3].map((index) => imageRow(index, { copy: SHORT })).join("")),
    );
    expect(rulesIn(html)).toContain("sparse-text-rows");
  });
  test("picture rows whose copy fills the row pass", () => {
    const html = email(
      section([1, 2, 3].map((index) => imageRow(index, { copy: LONG })).join("")),
    );
    expect(rulesIn(html)).not.toContain("sparse-text-rows");
  });
  test("a single sparse row is not a stack", () => {
    const html = email(section(imageRow(1, { copy: SHORT })));
    expect(rulesIn(html)).not.toContain("sparse-text-rows");
  });
  test("three full-width heading-and-line items between rules are flagged", () => {
    const items = [1, 2, 3]
      .map((index) => block(`${heading(`Perk ${index}`)}${text(SHORT)}`))
      .join(block("<hr/>"));
    expect(rulesIn(email(section(items)))).toContain("sparse-text-rows");
  });
  test("stacked items with full paragraphs pass", () => {
    const items = [1, 2, 3]
      .map((index) => block(`${heading(`Perk ${index}`)}${text(LONG)}`))
      .join(block("<hr/>"));
    expect(rulesIn(email(section(items)))).not.toContain("sparse-text-rows");
  });
});

describe("alignment-zigzag", () => {
  const splitHero = section(
    columns([
      { width: 55, inner: block(`${heading("Hero", { level: 1, size: 48 })}${text(LONG)}`) },
      { width: 45, inner: block(photo("hero"), 0) },
    ]),
  );
  test("a right-hand picture, a left band and a centered band are flagged", () => {
    const html = email(
      splitHero,
      section(block(text(LONG, "left"))),
      section(block(text(LONG, "center"))),
    );
    expect(rulesIn(html)).toContain("alignment-zigzag");
  });
  test("bands that stay on one axis pass", () => {
    const html = email(
      section(block(photo("hero"))),
      section(block(text(LONG, "center"))),
      section(block(text(LONG, "left"))),
      section(block(text(LONG, "center"))),
    );
    expect(rulesIn(html)).not.toContain("alignment-zigzag");
  });
});

describe("tight-section-gap", () => {
  test("a picture flush with the bottom of a split hero is tight against the next band", () => {
    const hero = section(
      columns([
        { width: 55, inner: block(`${heading("Hero", { level: 1, size: 48 })}${text(LONG)}`) },
        { width: 45, inner: block(photo("hero"), 0) },
      ]),
    );
    const html = email(hero, section(block(text(LONG))), section(block(text(LONG))));
    expect(rulesIn(html)).toContain("tight-section-gap");
  });
  test("a spacer block under the last block counts as space", () => {
    const html = email(
      section(`${block(text(LONG), 0)}<table width="100%"><tbody><tr><td data-id="__react-email-column" style="height:16px;font-size:1px;line-height:16px">&nbsp;</td></tr></tbody></table>`),
      section(block(text(LONG))),
      section(block(text(LONG))),
    );
    expect(rulesIn(html)).not.toContain("tight-section-gap");
  });
  test("a change of band color separates sections by itself", () => {
    const html = email(
      section(block(text(LONG), 0)),
      section(block(text(LONG)), "#1f3a5f"),
      section(block(text(LONG))),
    );
    expect(rulesIn(html)).not.toContain("tight-section-gap");
  });
});

describe("weak-heading-contrast", () => {
  test("a 32px headline over 16px body is flagged", () => {
    const html = email(section(block(`${heading("Hello", { level: 1, size: 32 })}${text(LONG)}`)));
    expect(rulesIn(html)).toContain("weak-heading-contrast");
  });
  test("a 48px headline over 16px body passes", () => {
    const html = email(section(block(`${heading("Hello", { level: 1, size: 48 })}${text(LONG)}`)));
    expect(rulesIn(html)).not.toContain("weak-heading-contrast");
  });
});

describe("image counting", () => {
  test("logo-sized tiles in a three-column grid are content, not logos", () => {
    const grid = columns(
      [1, 2, 3].map((index) => ({
        width: 33,
        inner: block(photo(`tile-${index}`, { radius: "", width: "160" })),
      })),
    );
    expect(countRealImages(parseHtml(email(section(grid))))).toBe(3);
  });
  test("a lone logo-sized picture in the header is still a logo", () => {
    expect(countRealImages(parseHtml(email(section(block(text(LONG))))))).toBe(
      0,
    );
  });
  test("a picture the pixel sidecar marks as flat color is not a photo", () => {
    const html = email(
      section(block(photo("blob"))),
      section(block(photo("real"))),
    );
    const facts = {
      images: { "https://cdn.example.com/blob.jpg": { isFlatColor: true } },
    };
    expect(countRealImages(parseHtml(html))).toBe(2);
    expect(countRealImages(parseHtml(html, facts))).toBe(1);
  });
});

describe("agreement", () => {
  const label = (choice: OwnerLabel["choice"]): OwnerLabel => ({
    slug: "brand",
    left: "A",
    right: "B",
    choice,
  });
  const draft = (score: number, sections = 6) => ({
    score,
    meetsBar: score >= 80,
    sections,
  });
  test("a winner pair agrees only when the winner scores strictly higher", () => {
    const pair = (left: number, right: number) =>
      judgePair({
        batch: "b",
        label: label("left"),
        left: draft(left),
        right: draft(right),
      }).isAgreeing;
    expect(pair(90, 80)).toBe(true);
    expect(pair(80, 80)).toBe(false);
  });
  test("same pairs need close scores and both-bad pairs need two failures", () => {
    const same = judgePair({
      batch: "b",
      label: label("same"),
      left: draft(90),
      right: draft(84),
    });
    expect(same.isAgreeing).toBe(true);
    const bothBad = judgePair({
      batch: "b",
      label: label("both-bad"),
      left: draft(70),
      right: draft(85),
    });
    expect(bothBad.isAgreeing).toBe(false);
  });
  test("pairs more than one section apart are unmatched and weigh half", () => {
    const matched = judgePair({
      batch: "b",
      label: label("left"),
      left: draft(90, 6),
      right: draft(80, 7),
    });
    const unmatched = judgePair({
      batch: "b",
      label: label("left"),
      left: draft(70, 4),
      right: draft(80, 7),
    });
    expect(matched.isMatched).toBe(true);
    expect(unmatched.isMatched).toBe(false);
    const summary = summarizeAgreement([matched, unmatched]);
    expect(summary.all).toEqual({ agreeing: 1, total: 2 });
    expect(summary.weightedShare).toBeCloseTo(1 / 1.5);
  });
});

describe("mask dominance across a set", () => {
  const input = (name: string, maskPlaces: Record<string, number>): VarietyInput => ({
    name,
    heroSignature: "1col.img.btn.head.base",
    sectionSignatures: [],
    maskPlaces,
  });
  test("one cut holding most masked places across several emails is reported", () => {
    const report = computeVarietyReport([
      input("a", { leaf: 3 }),
      input("b", { leaf: 3 }),
      input("c", { leaf: 2, arch: 1 }),
      input("d", { arch: 1 }),
    ]);
    expect(report.dominantMask?.shape).toBe("leaf");
    expect(report.dominantMask?.documents).toBe(3);
  });
  test("a balanced mix of cuts is not", () => {
    const report = computeVarietyReport([
      input("a", { leaf: 1 }),
      input("b", { arch: 1 }),
      input("c", { circle: 1 }),
      input("d", { leaf: 1, arch: 1 }),
    ]);
    expect(report.dominantMask).toBeNull();
  });
});

/*
  Calibration round 3: 45 same-content pairs (batch 04, three designs per
  brand). The design the owner preferred puts the hero on a color band with
  a shaped edge, a rounded picture beside the headline and thumbnail rows of
  photo plus copy.
*/

function wave(top: string, bottom: string): string {
  return block(
    `<img src="https://flock.example.com/d/v1/wave-down-24-4-${top}-${bottom}.png" alt="" width="600" style="display:block;width:100%"/>`,
    0,
  );
}

function thumbnailRow(index: number): string {
  return columns([
    { width: 27, inner: block(photo(`thumb-${index}`, { radius: "12px" }), 0) },
    { width: 73, inner: block(`${heading(`Item ${index}`)}${text(SHORT)}`, 0) },
  ]);
}

const HERO = block(`${heading("A calm headline", { level: 1, size: 48 })}${text(LONG)}`);

describe("sparse-text-rows spares thumbnail rows", () => {
  test("short copy beside small thumbnails passes", () => {
    const html = email(section([1, 2, 3].map(thumbnailRow).join("")));
    expect(rulesIn(html)).not.toContain("sparse-text-rows");
  });
  test("short copy beside half-width pictures is still flagged", () => {
    const html = email(
      section([1, 2, 3].map((index) => imageRow(index, { copy: SHORT })).join("")),
    );
    expect(rulesIn(html)).toContain("sparse-text-rows");
  });
});

describe("plain-hero", () => {
  test("a hero on the same background as the body is flagged", () => {
    const html = email(
      section(HERO),
      section(block(text(LONG))),
      section(block(text(LONG)), "#1f3a5f"),
    );
    expect(rulesIn(html)).toContain("plain-hero");
  });
  test("a hero on a color band passes", () => {
    const html = email(
      section(HERO, "#1f3a5f"),
      section(block(text(LONG))),
      section(block(text(LONG))),
    );
    expect(rulesIn(html)).not.toContain("plain-hero");
  });
  test("a hero on a full-bleed background photo passes", () => {
    const hero = section(HERO).replace(
      "background-color:#ffffff",
      "background-color:#ffffff;background-image:url('https://cdn.example.com/hero.jpg')",
    );
    const html = email(hero, section(block(text(LONG))), section(block(text(LONG))));
    expect(rulesIn(html)).not.toContain("plain-hero");
  });
});

describe("uneven-rhythm", () => {
  const rule = `<table width="100%"><tbody><tr><td data-id="__react-email-column" style="padding-top:8px;padding-bottom:24px"><hr style="margin:0"/></td></tr></tbody></table>`;
  function band(inner: string, { top, bottom }: { top: number; bottom: number }): string {
    return `<table width="100%" style="max-width:600px;width:100%;background-color:#ffffff"><tbody><tr style="width:100%"><td style="padding-top:${top}px;padding-bottom:${bottom}px;padding-left:24px;padding-right:24px">${inner}</td></tr></tbody></table>`;
  }
  test("a rule close under a paragraph with a wide gap to the next heading is flagged", () => {
    const html = email(
      band(`${block(`${heading("First")}${text(LONG)}`)}${rule}`, { top: 36, bottom: 12 }),
      band(`${block(`${heading("Second")}${text(LONG)}`)}${rule}`, { top: 36, bottom: 12 }),
      band(block(`${heading("Third")}${text(LONG)}`), { top: 36, bottom: 12 }),
    );
    expect(rulesIn(html)).toContain("uneven-rhythm");
  });
  test("a rule with matching space on both sides passes", () => {
    const even = `<table width="100%"><tbody><tr><td data-id="__react-email-column" style="padding-top:24px;padding-bottom:24px"><hr style="margin:0"/></td></tr></tbody></table>`;
    const html = email(
      band(`${block(`${heading("First")}${text(LONG)}`)}${even}`, { top: 24, bottom: 0 }),
      band(`${block(`${heading("Second")}${text(LONG)}`)}${even}`, { top: 24, bottom: 0 }),
      band(block(`${heading("Third")}${text(LONG)}`), { top: 24, bottom: 0 }),
    );
    expect(rulesIn(html)).not.toContain("uneven-rhythm");
  });
});

describe("shaped-band", () => {
  const GREEN = "006141";
  test("a wave pair around a white band in a colored email is flagged", () => {
    const html = email(
      section(wave(GREEN, "ffffff"), `#${GREEN}`),
      section(HERO),
      section(wave("ffffff", GREEN), `#${GREEN}`),
      section(block(text(LONG)), `#${GREEN}`),
      section(block(text(LONG)), `#${GREEN}`),
    );
    expect(rulesIn(html)).toContain("shaped-band");
  });
  test("a wave pair around a color band passes", () => {
    const html = email(
      section(wave("ffffff", GREEN)),
      section(HERO, `#${GREEN}`),
      section(wave(GREEN, "ffffff")),
      section(block(text(LONG))),
      section(block(text(LONG))),
    );
    expect(rulesIn(html)).not.toContain("shaped-band");
  });
  test("two wave pairs in one email are overuse", () => {
    const html = email(
      section(wave("ffffff", GREEN)),
      section(HERO, `#${GREEN}`),
      section(wave(GREEN, "ffffff")),
      section(block(text(LONG))),
      section(wave("ffffff", "1f3a5f")),
      section(block(text(LONG)), "#1f3a5f"),
      section(wave("1f3a5f", "ffffff")),
    );
    expect(rulesIn(html)).toContain("shaped-band");
  });
  test("a single wave edge on a later band beside one wave pair is not overuse", () => {
    const html = email(
      section(wave("ffffff", GREEN)),
      section(HERO, `#${GREEN}`),
      section(wave(GREEN, "ffffff")),
      section(block(text(LONG))),
      section(wave("ffffff", "d8d0c6")),
      section(block(text(LONG)), "#d8d0c6"),
    );
    expect(rulesIn(html)).not.toContain("shaped-band");
  });
});

describe("small-hero-image", () => {
  const splitHero = (background = "#ffffff") =>
    section(
      columns([
        { width: 45, inner: block(photo("hero"), 0) },
        { width: 55, inner: HERO },
      ]),
      background,
    );
  const rest = [section(block(text(LONG))), section(block(text(LONG)), "#1f3a5f")];
  test("a split hero with an inset picture on the plain background is flagged", () => {
    expect(rulesIn(email(splitHero(), ...rest))).toContain("small-hero-image");
  });
  test("a full-width hero picture on the plain background is not an inset", () => {
    const html = email(section(`${block(photo("hero"))}${HERO}`), ...rest);
    expect(rulesIn(html)).not.toContain("small-hero-image");
  });
  test("the same split hero on a color band passes", () => {
    expect(rulesIn(email(splitHero("#1f3a5f"), ...rest))).not.toContain(
      "small-hero-image",
    );
  });
  test("a one-color email pays at most two minors for its plain opening", () => {
    const flat = email(splitHero(), section(block(text(LONG))), section(block(text(LONG))));
    const opening = rulesIn(flat).filter((rule) =>
      ["flat-color", "plain-hero", "small-hero-image"].includes(rule),
    );
    expect(opening).toEqual(["flat-color", "plain-hero"]);
  });
});
