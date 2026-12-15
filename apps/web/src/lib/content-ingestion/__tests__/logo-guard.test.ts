import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchPageMock = vi.hoisted(() => vi.fn());
const isFetchAllowedByRobotsMock = vi.hoisted(() => vi.fn());
const rehostImageToStorageMock = vi.hoisted(() => vi.fn());
const fetchTextResourceMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/brand-kit-extraction/fetch-page", () => ({
  fetchPage: fetchPageMock,
  fetchTextResource: fetchTextResourceMock,
}));
vi.mock("../robots", () => ({ isFetchAllowedByRobots: isFetchAllowedByRobotsMock }));
vi.mock("../rehost-image", () => ({ rehostImageToStorage: rehostImageToStorageMock }));
vi.mock("../search-web", () => ({ searchPublicWeb: vi.fn().mockResolvedValue({ status: "unavailable" }) }));

import { attachImagesToSections, ingestPage } from "../ingest-page";
import { extractPage } from "../extract-page";
import { applyLogoGuard, isLogoCandidate, logoKeyOf } from "../logo-guard";
import type { ClassifyFn, PageClassification } from "../classify-page";
import type { ImageCandidate, PageScrape } from "../page-scrape";

const PAGE_URL = "https://fernway.example/products/wool-runner-mizzle";
const HTML = readFileSync(join(__dirname, "fixtures", "shoe-brand-page.html"), "utf8");

function candidatesOf(html: string): ImageCandidate[] {
  const extracted = extractPage({ html, finalUrl: PAGE_URL });
  if (!extracted.isOk) throw new Error("fixture did not extract");
  return extracted.scrape.imageCandidates;
}

function idOf(candidates: ImageCandidate[], fragment: string): string {
  const found = candidates.find((candidate) => candidate.sourceUrl.includes(fragment));
  if (found === undefined) throw new Error(`no candidate ${fragment}`);
  return found.id;
}

/*
  A reader that makes the mistake seen in production: the logo card and the
  header mark are called the lead, and the real product photos are left over.
*/
function logoLabellingReader(candidates: ImageCandidate[]): ClassifyFn {
  return async () => ({
    pageType: "product",
    confidence: "high",
    sourceSummary: "A shoe page.",
    isPlanUsable: true,
    images: [
      { candidateId: idOf(candidates, "fernway-logo-card"), role: "lead" },
      { candidateId: idOf(candidates, "fernway-mark-300x80"), role: "supporting" },
      { candidateId: idOf(candidates, "mizzle-side"), role: "supporting" },
    ],
    sections: [
      { templateId: "hero", copy: { headline: "Wool Runner Mizzles", body: "Dry feet." }, sourceBlockIndices: [0], rationale: "Opening." },
      { templateId: "product", copy: { headline: "Side view", body: "Wool." }, sourceBlockIndices: [0], rationale: "Product." },
    ],
  });
}

beforeEach(() => {
  fetchPageMock.mockReset().mockResolvedValue({ isOk: true, html: HTML, finalUrl: PAGE_URL });
  isFetchAllowedByRobotsMock.mockReset().mockResolvedValue(true);
  fetchTextResourceMock.mockReset().mockResolvedValue(null);
  rehostImageToStorageMock
    .mockReset()
    .mockImplementation(async ({ imageUrl }: { imageUrl: string }) => `https://store.test/${imageUrl.split("/").pop()}`);
});

describe("read_web_page never treats a logo as a photo", () => {
  it("returns the largest content photo as the lead when the reader called a logo card the lead", async () => {
    const candidates = candidatesOf(HTML);
    const result = await ingestPage({ url: PAGE_URL, classify: logoLabellingReader(candidates) });
    expect(result.isOk).toBe(true);
    if (!result.isOk) return;
    const lead = result.page.images.find((image) => image.role === "lead");
    expect(lead?.url).toBe("https://store.test/mizzle-side.jpg");
    expect(result.page.images.every((image) => !/logo|mark|wordmark/.test(image.url))).toBe(true);
  });

  it("never hands a logo to a hero as its imageSrc, and reports logos separately", async () => {
    const candidates = candidatesOf(HTML);
    const result = await ingestPage({ url: PAGE_URL, classify: logoLabellingReader(candidates) });
    expect(result.isOk).toBe(true);
    if (!result.isOk) return;
    const heroSrc = result.page.sections.map((section) => (section.params as { imageSrc?: string }).imageSrc);
    for (const src of heroSrc) {
      expect(src ?? "").not.toMatch(/logo|mark|wordmark/);
    }
    expect(result.page.sections[0].params).toMatchObject({ imageSrc: "https://store.test/mizzle-side.jpg" });
    expect(result.page.logos?.length).toBe(1);
    expect(result.page.logos?.[0].role).toBe("logo");
  });

  it("picks the largest content photo when the page has no reader at all", async () => {
    const result = await ingestPage({ url: PAGE_URL });
    expect(result.isOk).toBe(true);
    if (!result.isOk) return;
    expect(result.page.images.map((image) => image.url)).toEqual(["https://store.test/mizzle-hero.jpg"]);
    expect(result.page.images[0].role).toBe("lead");
  });

  it("treats an image matching the caller's known logo as a logo even with a bland filename", async () => {
    const html = `<html><head><title>Sale</title></head><body><main><p>Big sale on everything this weekend only for members. Our Wool Runner Mizzle is built from responsibly sourced merino that sheds light rain, repels splashes and still breathes on warm days. Every pair is machine washable, ships in recycled packaging, and carries a carbon footprint figure on the box so you can see exactly what you are buying. Try a pair for thirty days and send them back if they do not fit your feet.</p>
      <img src="https://cdn.fernway.example/a/b/c9f3.png?w=300" alt="Spring" width="300" height="300">
      <img src="https://cdn.fernway.example/a/photo-1.jpg" alt="Spring look" width="1000" height="700"></main></body></html>`;
    fetchPageMock.mockResolvedValue({ isOk: true, html, finalUrl: PAGE_URL });
    const result = await ingestPage({
      url: PAGE_URL,
      knownLogoUrls: ["https://cdn.fernway.example/a/b/c9f3-150x150.png"],
      classify: async () => ({
        pageType: "other",
        confidence: "high",
        sourceSummary: "Sale.",
        isPlanUsable: true,
        images: [
          { candidateId: "img_1", role: "lead" },
          { candidateId: "img_2", role: "supporting" },
        ],
        sections: [{ templateId: "hero", copy: { headline: "Sale", body: "Big." }, sourceBlockIndices: [0], rationale: "Opening." }],
      }),
    });
    expect(result.isOk).toBe(true);
    if (!result.isOk) return;
    expect(result.page.images).toEqual([expect.objectContaining({ role: "lead", url: "https://store.test/photo-1.jpg" })]);
  });
});

describe("logo detection", () => {
  const base: ImageCandidate = {
    id: "img_1",
    sourceUrl: "https://shop.example/media/a.jpg",
    documentOrder: 1,
    origin: "inline",
    hints: [],
  };
  const isLogo = (overrides: Partial<ImageCandidate>, siteName = "Fernway") =>
    isLogoCandidate({ candidate: { ...base, ...overrides }, siteName });

  it("flags svg, wordmark filenames, brand-name-only alt and wide strips", () => {
    expect(isLogo({ sourceUrl: "https://shop.example/x.svg" })).toBe(true);
    expect(isLogo({ sourceUrl: "https://shop.example/img/brand_logo_white.png" })).toBe(true);
    expect(isLogo({ alt: "Fernway" })).toBe(true);
    expect(isLogo({ width: 600, height: 80 })).toBe(true);
  });

  it("flags header and nav images that are marks but not a large header photo", () => {
    expect(isLogo({ hints: ["in-header"], width: 160, height: 50 })).toBe(true);
    expect(isLogo({ hints: ["in-nav"], width: 220, height: 140 })).toBe(true);
    expect(isLogo({ hints: ["in-header"], width: 1600, height: 900 })).toBe(false);
  });

  it("leaves content photos and portraits alone", () => {
    expect(isLogo({ alt: "Wool Runner in rain", width: 1600, height: 1000 })).toBe(false);
    expect(isLogo({ alt: "Fernway", hints: ["portrait-ish"] }, "Fernway")).toBe(false);
    expect(isLogo({ alt: "Rowan Ellis smiling", width: 400, height: 400 }, "Rowan Ellis")).toBe(false);
  });

  it("matches a logo across size suffix, retina marker and extension", () => {
    expect(logoKeyOf("https://c.example/l/mark-300x80.png?v=2")).toBe(logoKeyOf("https://c.example/l/mark.webp"));
    expect(logoKeyOf("https://c.example/l/mark@2x.png")).toBe(logoKeyOf("https://c.example/l/mark.png"));
  });
});

describe("extraction hints used by the guard", () => {
  it("marks images inside the header and nav, and the schema.org logo", () => {
    const candidates = candidatesOf(HTML);
    const byFragment = (fragment: string) => candidates.find((candidate) => candidate.sourceUrl.includes(fragment));
    expect(byFragment("fernway-mark-300x80")?.hints).toContain("in-header");
    expect(byFragment("flyout")?.hints).toContain("in-nav");
    expect(byFragment("fernway-mark.png")?.hints).toContain("logo-ish");
    expect(byFragment("mizzle-hero")?.hints).not.toContain("in-header");
  });
});

describe("attachImagesToSections", () => {
  it("never uses a logo-role image as a section photo", () => {
    const sections = attachImagesToSections({
      sections: [{ templateId: "hero", params: {}, sourceBlockIndices: [], rationale: "" }],
      images: [
        { url: "https://store.test/logo.png", role: "logo" },
        { url: "https://store.test/photo.jpg", role: "lead" },
      ],
    });
    expect(sections[0].params.imageSrc).toBe("https://store.test/photo.jpg");
  });
});

describe("the fallback lead is a photo, not a map or a screenshot (batch 03)", () => {
  const SQUARESPACE = "https://images.squarespace-cdn.com/content/v1/5228";
  const candidates: ImageCandidate[] = [
    { id: "img_1", sourceUrl: `${SQUARESPACE}/favicon.ico`, documentOrder: 1, origin: "link-icon", hints: ["icon-ish"] },
    {
      id: "img_2",
      sourceUrl: "http://static1.squarespace.com/static/5228/t/648a/Screen+Shot+2018-09-18+at+2.08.38+AM.png?format=1500w",
      documentOrder: 2,
      origin: "og-image",
      hints: [],
    },
    { id: "img_5", sourceUrl: `${SQUARESPACE}/EmptyWolfLogo_sm.png`, alt: "Sea Wolf", documentOrder: 5, origin: "inline", hints: ["in-header"] },
    { id: "img_7", sourceUrl: `${SQUARESPACE}/IMG_1019.JPG`, alt: "IMG_1019.JPG", documentOrder: 7, origin: "inline", hints: [] },
    { id: "img_8", sourceUrl: `${SQUARESPACE}/_87A1476.jpg`, alt: "_87A1476.jpg", documentOrder: 8, origin: "inline", hints: [] },
    { id: "img_9", sourceUrl: `${SQUARESPACE}/store-map.png`, alt: "Map of our stores", documentOrder: 9, origin: "inline", hints: [] },
  ];
  const scrape = { siteName: "Sea Wolf", imageCandidates: candidates } as unknown as PageScrape;
  const reading = (images: PageClassification["images"]) =>
    ({ pageType: "other", confidence: "high", sourceSummary: "", isPlanUsable: true, images, sections: [] }) as unknown as PageClassification;

  it("promotes a supporting photo over the page's screenshot of a map", () => {
    const result = applyLogoGuard({
      classification: reading([
        { candidateId: "img_5", role: "lead" },
        { candidateId: "img_2", role: "supporting" },
        { candidateId: "img_7", role: "supporting" },
        { candidateId: "img_8", role: "supporting" },
      ]),
      scrape,
    });
    expect(result.images.find((image) => image.role === "lead")?.candidateId).toBe("img_7");
  });

  it("passes over a map when it picks the lead from the whole page", () => {
    const result = applyLogoGuard({
      classification: reading([{ candidateId: "img_5", role: "lead" }]),
      scrape: { ...scrape, imageCandidates: candidates.filter((candidate) => candidate.id !== "img_7" && candidate.id !== "img_8").concat([{ ...candidates[4]!, documentOrder: 10 }]) } as PageScrape,
    });
    expect(result.images.find((image) => image.role === "lead")?.candidateId).toBe("img_8");
  });

  it("takes a photo from the page over a supporting screenshot", () => {
    const result = applyLogoGuard({
      classification: reading([
        { candidateId: "img_5", role: "lead" },
        { candidateId: "img_2", role: "supporting" },
      ]),
      scrape,
    });
    expect(result.images.find((image) => image.role === "lead")?.candidateId).toBe("img_7");
  });

  it("still takes a map when nothing else is left", () => {
    const result = applyLogoGuard({
      classification: reading([
        { candidateId: "img_5", role: "lead" },
        { candidateId: "img_2", role: "supporting" },
      ]),
      scrape: { ...scrape, imageCandidates: candidates.filter((candidate) => !["img_7", "img_8"].includes(candidate.id)) } as PageScrape,
    });
    expect(result.images.find((image) => image.role === "lead")?.candidateId).toBe("img_2");
  });
});
