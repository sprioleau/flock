import { describe, expect, it } from "vitest";
import {
  applyOperations,
  buildComposedDrafts,
  createEmptyDocument,
  createStarterDocument,
  resolveCreateDraftCommand,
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

function composeOps(sections: { templateId: string; params?: Record<string, unknown> }[]): Operation[] {
  const command = resolveCreateDraftCommand({ drafts: [{ sections }] });
  const [composed] = buildComposedDrafts({ sourceDoc: createEmptyDocument(), command, shouldCarryOverSourceCopy: false });
  return composed!.ops;
}

function fillAndApply(ops: Operation[], sources: AgentImageSources): EmailDocument {
  const pool = buildAgentImagePool({ draftDoc: createEmptyDocument(), sources });
  const result = applyOperations(createEmptyDocument(), fillOperationImages({ ops, pool }).ops);
  if (!result.isOk) throw new Error("apply failed");
  return result.doc;
}

/*
  The photo of the product tile whose name is `name`: tiles are a column
  holding the photo and the name.
*/
function tilePhoto(doc: EmailDocument, name: string): string | undefined {
  const blocks = Object.values(doc);
  const text = blocks.find((block) => block.type === "text" && JSON.stringify(block.properties).includes(name));
  const tile = blocks.find((block) => block.id === text?.parentId);
  const image = blocks.find((block) => block.type === "image" && block.parentId === tile?.id);
  return image?.type === "image" ? image.properties.src : undefined;
}

const HERO = {
  templateId: "hero-split",
  params: { headline: "A note on gifting", body: "We made a guide for that.", ctaLabel: "Shop", ctaHref: "https://fellow.test" },
};
const KETTLE = "https://cdn.fellow.test/kettle.jpg";
const MUG = "https://cdn.fellow.test/mug.jpg";
const CANISTER = "https://cdn.fellow.test/canister.jpg";
const FLAT_LAY = "https://cdn.fellow.test/flat-lay.jpg";
const MATCHA = "https://cdn.test/api/storage/0d7f";
const PICKS = {
  templateId: "product-grid",
  params: {
    heading: "Considered picks",
    products: [
      { name: "Corvo EKG Electric Kettle", price: "$195", imageAlt: "Corvo EKG kettle" },
      { name: "Carter Move Mug", price: "$30", imageAlt: "Carter Move Mug" },
      { name: "Atmos Vacuum Canister", price: "$40", imageAlt: "Atmos canister" },
    ],
  },
};

describe("agent image fill: photos match their captions", () => {
  it("puts each product's own photo in its tile, whatever order the photos come in", () => {
    const doc = fillAndApply(composeOps([HERO, PICKS]), {
      libraryImages: [],
      brandImageUrls: [FLAT_LAY, CANISTER, KETTLE, MUG],
      brandLogoUrl: null,
      brandName: "Fellow",
      imageDescriptions: new Map([
        [FLAT_LAY, "Fellow coffee gifts flat lay"],
        [KETTLE, "Corvo EKG Electric Kettle in matte black"],
        [MUG, "Carter Move Mug in Electric Cobalt"],
        [CANISTER, "Atmos Vacuum Canister with coffee beans"],
      ]),
    });
    expect(tilePhoto(doc, "Corvo EKG Electric Kettle")).toBe(KETTLE);
    expect(tilePhoto(doc, "Carter Move Mug")).toBe(MUG);
    expect(tilePhoto(doc, "Atmos Vacuum Canister")).toBe(CANISTER);
    expect(imagesOf(doc)[0]).toBe(FLAT_LAY);
  });

  it("leaves a tile's sample in place rather than show a different named product", () => {
    const doc = fillAndApply(composeOps([PICKS]), {
      libraryImages: [],
      brandImageUrls: [KETTLE, MUG, MATCHA],
      brandLogoUrl: null,
      brandName: "Fellow",
      imageDescriptions: new Map([
        [KETTLE, "Corvo EKG Electric Kettle"],
        [MUG, "Carter Move Mug"],
        [MATCHA, "Matcha Kit with whisk"],
      ]),
    });
    expect(tilePhoto(doc, "Atmos Vacuum Canister")).toMatch(/placehold\.co/);
  });

  it("hands photos out in order when nothing describes them", () => {
    const opaque = ["https://cdn.test/api/storage/0d7f", "https://cdn.test/api/storage/692b", "https://cdn.test/api/storage/ee0c"];
    const doc = fillAndApply(composeOps([PICKS]), { libraryImages: [], brandImageUrls: opaque, brandLogoUrl: null });
    expect(tilePhoto(doc, "Corvo EKG Electric Kettle")).toBe(opaque[0]);
    expect(tilePhoto(doc, "Atmos Vacuum Canister")).toBe(opaque[2]);
  });
});

describe("agent image fill: the hero is not repeated", () => {
  it("does not reuse the hero photo lower in an email it builds, even when the pool runs out", () => {
    const doc = fillAndApply(composeOps([HERO, PICKS]), {
      libraryImages: [],
      brandImageUrls: [FLAT_LAY, MUG],
      brandLogoUrl: null,
    });
    const srcs = imagesOf(doc);
    expect(srcs[0]).toBe(FLAT_LAY);
    expect(srcs.filter((src) => src === FLAT_LAY)).toHaveLength(1);
  });
});

describe("agent image fill: renderer-drawn images are not photos", () => {
  it("leaves the draft's shaped divider out of the photo pool", () => {
    const doc = createStarterDocument();
    const dividerUrl = "https://flockto.email/d/v1/slant-down-40-1-ffffff-b64c26.png";
    const section = Object.values(doc).find((block) => block.type === "section");
    const withDivider = applyOperations(doc, [
      {
        name: "addBlock",
        parentId: section!.id,
        index: 0,
        block: { id: "img_dv01", type: "image", parentId: section!.id, childrenIds: [], properties: { src: dividerUrl, alt: "" } },
      } as Operation,
    ]);
    if (!withDivider.isOk) throw new Error(JSON.stringify(withDivider));
    const pool = buildAgentImagePool({
      draftDoc: withDivider.doc,
      sources: { libraryImages: [{ url: dividerUrl, kind: "uploaded" }], brandImageUrls: [], brandLogoUrl: null },
    });
    expect(pool.photos).not.toContain(dividerUrl);
  });
});
