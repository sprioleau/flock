import { describe, expect, it } from "vitest";
import {
  applyOperations,
  createStarterDocument,
  resolveRebuildEmailCommand,
  ROOT_BLOCK_ID,
  type EmailDocument,
  type Operation,
} from "@flock/email-sdk";
import { buildAgentImagePool, fillOperationImages, type AgentImageSources } from "./agent-image-fill";
import { runRebuildEmail } from "./rebuild-email-executor";

const SOURCES: AgentImageSources = {
  libraryImages: [
    { url: "https://cdn.example.com/generated-shoe.png", kind: "generated" },
    { url: "https://cdn.example.com/other-brand.jpg", kind: "scraped" },
    { url: "https://cdn.example.com/logo.svg", kind: "logo" },
  ],
  brandImageUrls: ["https://cdn.example.com/allbirds-runner.jpg"],
  brandLogoUrl: "https://cdn.example.com/allbirds-logo.svg",
};

function imagesOf(doc: EmailDocument): string[] {
  return Object.values(doc).flatMap((block) =>
    block.type === "image" ? [block.properties.src] : [],
  );
}

function createStore(initial: EmailDocument) {
  let doc = initial;
  return {
    getState: () => ({
      doc,
      dispatchBatch: (ops: Operation[]) => {
        const result = applyOperations(doc, ops);
        if (!result.isOk) return { isOk: false, errors: [{ message: "failed" }] };
        doc = result.doc;
        return { isOk: true };
      },
    }),
  };
}

describe("agent image fill", () => {
  it("never offers another brand's scraped library photos", () => {
    const pool = buildAgentImagePool({ draftDoc: createStarterDocument(), sources: SOURCES });
    expect(pool.photos).toContain("https://cdn.example.com/allbirds-runner.jpg");
    expect(pool.photos).toContain("https://cdn.example.com/generated-shoe.png");
    expect(pool.photos).not.toContain("https://cdn.example.com/other-brand.jpg");
    expect(pool.logo).toBe("https://cdn.example.com/allbirds-logo.svg");
  });

  it("treats an unmarked image whose alt ends in logo as the draft's logo, not a photo", () => {
    const doc = createStarterDocument();
    const imageId = Object.values(doc).find((block) => block.type === "image")?.id;
    expect(imageId).toBeDefined();
    const withLogo = applyOperations(doc, [
      {
        name: "updateBlockProperties",
        blockId: imageId!,
        properties: { src: "https://cdn.example.com/flock-logo.png", alt: "Flock logo" },
      },
    ]);
    expect(withLogo.isOk).toBe(true);
    if (!withLogo.isOk) return;
    const pool = buildAgentImagePool({ draftDoc: withLogo.doc, sources: { ...SOURCES, brandLogoUrl: null } });
    expect(pool.logo).toBe("https://cdn.example.com/flock-logo.png");
    expect(pool.photos).not.toContain("https://cdn.example.com/flock-logo.png");
  });

  it("leaves ops alone when the pool is empty", () => {
    const ops: Operation[] = [];
    expect(fillOperationImages({ ops, pool: { photos: [], logo: null } }).filledImageCount).toBe(0);
  });
});

/*
  The reported turn, end to end in the browser half: a redesign of the draft
  on screen must land as a whole email with the user's images, not one
  section with a "600 × 600" box.
*/
describe("runRebuildEmail", () => {
  it("replaces the draft with a full email and fills its photo and logo slots", () => {
    const store = createStore(createStarterDocument());
    const report = runRebuildEmail({
      store: store as never,
      command: resolveRebuildEmailCommand({
        sections: [
          { templateId: "header", params: { brandName: "Allbirds" } },
          { templateId: "hero", params: { headline: "Nature's greatest runner", body: "Made from trees." } },
          {
            templateId: "product",
            params: {
              name: "Tree Runner NZ",
              description: "Light and breathable.",
              ctaLabel: "Shop now",
              ctaHref: "https://www.allbirds.com",
            },
          },
          { templateId: "footer", params: { companyName: "Allbirds" } },
        ],
        dividers: "none",
      }),
      sources: SOURCES,
      brandTreatment: null,
      dispatchMeta: {},
    });
    expect(report.isApplied).toBe(true);
    expect(report.sectionCount).toBeGreaterThanOrEqual(3);
    const doc = store.getState().doc;
    expect(doc[ROOT_BLOCK_ID]?.childrenIds.length).toBe(report.sectionCount);
    const images = imagesOf(doc);
    expect(images).toContain("https://cdn.example.com/allbirds-logo.svg");
    expect(images.some((src) => src === "https://cdn.example.com/allbirds-runner.jpg")).toBe(true);
    expect(report.filledImageCount).toBeGreaterThan(0);
  });
});

/*
  The reported crop: a wide product screenshot placed in a split hero's
  photo half was cut to its middle third to match the height of the copy.
*/
describe("wide images in fill-row slots", () => {
  const SCREENSHOT = "https://cdn.example.com/app-screenshot.png";
  const PORTRAIT = "https://cdn.example.com/runner-portrait.jpg";

  function rebuildHeroSplit(sources: AgentImageSources) {
    const store = createStore(createStarterDocument());
    runRebuildEmail({
      store: store as never,
      command: resolveRebuildEmailCommand({
        sections: [
          {
            templateId: "hero-split",
            params: {
              headline: "Your next email, designed in minutes",
              body: "Start from finished drafts and edit instead of starting from a blank page.",
              ctaLabel: "Try it free",
              ctaHref: "https://example.com",
            },
          },
        ],
        dividers: "none",
      }),
      sources,
      brandTreatment: null,
      dispatchMeta: {},
    });
    return Object.values(store.getState().doc).filter(
      (block) => block.type === "image" && !/logo$/i.test(block.properties.alt.trim()),
    );
  }

  it("prefers an image that is not wide for the photo half of a split hero", () => {
    const images = rebuildHeroSplit({
      libraryImages: [],
      brandImageUrls: [SCREENSHOT, PORTRAIT],
      brandLogoUrl: null,
      imageAspects: new Map([
        [SCREENSHOT, 1.9],
        [PORTRAIT, 0.8],
      ]),
    });
    const filled = images.find((block) => block.type === "image" && block.properties.src === PORTRAIT);
    expect(filled).toBeDefined();
    expect(filled?.type === "image" && filled.properties.fillRow).toBeDefined();
  });

  it("shows a wide image whole when it is the only choice", () => {
    const images = rebuildHeroSplit({
      libraryImages: [],
      brandImageUrls: [SCREENSHOT],
      brandLogoUrl: null,
      imageAspects: new Map([[SCREENSHOT, 1.9]]),
    });
    const filled = images.find((block) => block.type === "image" && block.properties.src === SCREENSHOT);
    expect(filled).toBeDefined();
    expect(filled?.type === "image" ? filled.properties.fillRow : "missing").toBeUndefined();
  });

  it("keeps the fill when the image shape is not known yet", () => {
    const images = rebuildHeroSplit({ libraryImages: [], brandImageUrls: [SCREENSHOT], brandLogoUrl: null });
    const filled = images.find((block) => block.type === "image" && block.properties.src === SCREENSHOT);
    expect(filled?.type === "image" && filled.properties.fillRow).toBeDefined();
  });
});
