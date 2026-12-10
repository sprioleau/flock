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
