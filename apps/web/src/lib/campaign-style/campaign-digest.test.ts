import { describe, expect, it } from "vitest";
import { importHtmlEmail } from "../html-email-import";
import { compressRuns, digestCampaign, digestCampaigns } from "./campaign-digest";

/*
  The digest is read from documents the real HTML importer produced, since
  that is what an imported campaign is. Each fixture is a small email in one
  of the three shapes past campaigns come in.
*/

const PREHEADER = `<div style="display:none;color:#ffffff">Out now ${"͏ ".repeat(80)}</div>`;

function table(inner: string, background = "#ffffff"): string {
  return `<table width="600" style="background-color:${background}"><tr><td>${inner}</td></tr></table>`;
}

const FOOTER = table(`<p style="font-size:10px">No longer want these? <a href="https://x.test/u">Unsubscribe</a>. © 2026 Brand.</p>`);

function imageSlicedEmail(slices: number): string {
  const images = Array.from({ length: slices }, (_, index) =>
    table(`<img src="https://cdn.test/slice-${index}.jpg" width="600" alt="Slice ${index} with a headline and a button baked in">`),
  ).join("");
  return `<html><body>${PREHEADER}${images}${FOOTER}</body></html>`;
}

function letterEmail(): string {
  const paragraphs = Array.from(
    { length: 6 },
    () => "<p>It has been a while since I wrote, so here is what we have been cooking in the kitchen and why it matters.</p>",
  ).join("");
  return `<html><body>${table(`<p>Hi friend,</p>${paragraphs}<p>Andrew</p>`)}${FOOTER}</body></html>`;
}

function designedEmail(): string {
  const logo = table(`<img src="https://cdn.test/logo.png" width="140" alt="Brand logo">`);
  const hero = table(
    `<img src="https://cdn.test/hero.jpg" width="600" alt="A sunlit bedroom"><h1 style="font-family:Georgia">New linen, softer than ever</h1><a href="https://x.test" style="background-color:#222222;color:#ffffff;border-radius:999px;padding:12px 24px;display:inline-block">Shop linen</a>`,
  );
  const grid = `<table width="600"><tr>
    <td width="50%"><img src="https://cdn.test/a.jpg" width="290" alt="Pillow"><p>Pillow</p><a href="https://x.test/a" style="background-color:#222222;color:#ffffff;border-radius:999px;padding:10px 20px;display:inline-block">Shop</a></td>
    <td width="50%"><img src="https://cdn.test/b.jpg" width="290" alt="Duvet"><p>Duvet</p><a href="https://x.test/b" style="background-color:#222222;color:#ffffff;border-radius:999px;padding:10px 20px;display:inline-block">Shop</a></td>
  </tr></table>`;
  return `<html><body>${logo}${hero}${grid}${FOOTER}</body></html>`;
}

function digestOf(name: string, html: string) {
  return digestCampaign({ name, doc: importHtmlEmail({ html }).document });
}

describe("digestCampaign", () => {
  it("reads an email built from full-width image slices as image-sliced", () => {
    const digest = digestOf("sliced", imageSlicedEmail(5));
    expect(digest.format).toBe("image-sliced");
    expect(digest.imageCount).toBe(5);
    expect(digest.sections.at(-1)).toBe("footer");
  });

  it("does not count the invisible preheader padding as words or as a section", () => {
    const digest = digestOf("sliced", imageSlicedEmail(3));
    expect(digest.wordCount).toBeLessThan(40);
    expect(digest.sections[0]).not.toBe("text");
  });

  it("reads a note from a person with no photos as a letter", () => {
    const digest = digestOf("letter", letterEmail());
    expect(digest.format).toBe("letter");
    expect(digest.imageCount).toBe(0);
  });

  it("names a logo header, a photo hero, side-by-side product cards and pill buttons", () => {
    const digest = digestOf("designed", designedEmail());
    expect(digest.format).toBe("designed");
    expect(digest.sections[0]).toBe("header");
    expect(digest.sections).toContain("product-cards");
    expect(digest.sections.at(-1)).toBe("footer");
    expect(digest.buttonShapes).toEqual(["pill"]);
    expect(digest.buttonFills).toEqual(["filled"]);
  });
});

describe("digestCampaigns", () => {
  it("marks a fact as recurring only when at least half the campaigns show it", () => {
    const set = digestCampaigns([
      { name: "a", doc: importHtmlEmail({ html: imageSlicedEmail(4) }).document },
      { name: "b", doc: importHtmlEmail({ html: imageSlicedEmail(6) }).document },
      { name: "c", doc: importHtmlEmail({ html: imageSlicedEmail(5) }).document },
      { name: "d", doc: importHtmlEmail({ html: letterEmail() }).document },
    ]);
    const sliced = set.patterns.find((pattern) => pattern.pattern.startsWith("Built as full-width image slices"));
    expect(sliced?.campaignCount).toBe(3);
    expect(set.patterns.some((pattern) => pattern.pattern.startsWith("A plain letter"))).toBe(false);
    expect(set.markdown).toContain("How they are built: 3 image-sliced, 1 letter.");
    expect(set.markdown).toContain("image ×");
  });

  it("writes an before a section kind that starts with a vowel", () => {
    const set = digestCampaigns([
      { name: "a", doc: importHtmlEmail({ html: imageSlicedEmail(4) }).document },
      { name: "b", doc: importHtmlEmail({ html: imageSlicedEmail(5) }).document },
    ]);
    expect(set.markdown).toContain("Uses an image section");
    expect(set.markdown).not.toContain("a image");
  });

  it("never calls a single email a pattern", () => {
    const set = digestCampaigns([{ name: "only", doc: importHtmlEmail({ html: designedEmail() }).document }]);
    expect(set.patterns).toEqual([]);
    expect(set.markdown).toContain("Nothing recurs");
  });
});

describe("compressRuns", () => {
  it("collapses repeated section kinds", () => {
    expect(compressRuns(["header", "image", "image", "image", "footer", "footer"])).toEqual(["header", "image ×3", "footer ×2"]);
  });
});

describe("recurring modules", () => {
  it("finds the module the brand repeats and says where each copy lives", () => {
    const set = digestCampaigns(
      ["a", "b", "c"].map((name) => ({ name, documentId: `doc-${name}`, doc: importHtmlEmail({ html: designedEmail() }).document })),
    );
    expect(set.recurringModules.length).toBeGreaterThan(0);
    const hero = set.recurringModules.find((item) => item.kind.startsWith("hero"));
    expect(hero).toBeDefined();
    expect(set.markdown).toContain("## Recurring modules");
    expect(set.markdown).toContain("doc-a");
    expect(set.campaigns[0]!.modules.every((item) => item.sectionIds.length > 0 && item.signature.length > 0)).toBe(true);
  });

  it("finds nothing recurring in one-off layouts", () => {
    const set = digestCampaigns([
      { name: "letter", doc: importHtmlEmail({ html: letterEmail() }).document },
      { name: "sliced", doc: importHtmlEmail({ html: imageSlicedEmail(3) }).document },
    ]);
    expect(set.recurringModules.filter((item) => item.kind !== "footer")).toEqual([]);
  });
});

describe("GIFs", () => {
  it("counts GIF images per email and across the set", () => {
    const gifEmail = `<html><body>${table(`<img src="https://cdn.test/pour.gif?v=2" width="600" alt="Oil pouring">`)}${table(`<img src="https://cdn.test/still.jpg" width="600" alt="Bottle">`)}${FOOTER}</body></html>`;
    const set = digestCampaigns([
      { name: "gif", doc: importHtmlEmail({ html: gifEmail }).document },
      { name: "plain", doc: importHtmlEmail({ html: designedEmail() }).document },
    ]);
    expect(set.campaigns[0]!.gifCount).toBe(1);
    expect(set.campaigns[1]!.gifCount).toBe(0);
    expect(set.markdown).toContain("1 GIF");
    expect(set.markdown).toContain("GIFs (likely animated): 1 in 1 of 2 emails (gif)");
  });
});
