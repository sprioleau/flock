import path from "node:path";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import {
  applyOperations,
  createStarterDocument,
  getSectionTemplate,
  resolveRebuildEmailCommand,
  type Block,
  type EmailDocument,
  type Operation,
} from "@flock/email-sdk";
import {
  computeImageFingerprint,
  FINGERPRINT_SAMPLE_HEIGHT,
  FINGERPRINT_SAMPLE_WIDTH,
  isLookalike,
  type ImageFingerprint,
} from "@/lib/image-fingerprint";
import { buildSectionImageFillOps, fillOperationImages, type AgentImagePool, type AgentImageSources } from "./agent-image-fill";
import { planOverlayPlacement } from "./agent-image-choice";
import { runRebuildEmail } from "./rebuild-email-executor";

/*
  Image choice inside one email, against the demo brands' real photos:
  near-identical shots spread out, product sets may repeat a subject but not
  a shot, logos never sit under overlay type, and overlay type moves off a
  known face.
*/

const DEMO = path.resolve(__dirname, "../../../../public/demo-brands");

async function fingerprintOf(input: Buffer | string): Promise<ImageFingerprint> {
  const { data, info } = await sharp(input)
    .resize(FINGERPRINT_SAMPLE_WIDTH, FINGERPRINT_SAMPLE_HEIGHT, { fit: "fill" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return computeImageFingerprint({ rgba: data, width: info.width, height: info.height });
}

async function cropOf(file: string, { left, top }: { left: number; top: number }): Promise<Buffer> {
  const { width = 0, height = 0 } = await sharp(file).metadata();
  return sharp(file)
    .extract({
      left: Math.round(width * left),
      top: Math.round(height * top),
      width: Math.round(width * 0.85),
      height: Math.round(height * 0.85),
    })
    .toBuffer();
}

const URL = {
  surf: "https://cdn.example.com/surf.jpg",
  surfCrop: "https://cdn.example.com/surf-detail.jpg",
  surfBright: "https://cdn.example.com/surf-morning.jpg",
  canoes: "https://cdn.example.com/canoes.jpg",
  climbing: "https://cdn.example.com/climbing.jpg",
  repair: "https://cdn.example.com/repair.jpg",
  blueShoe: "https://cdn.example.com/cruiser-blue.jpg",
  blueShoeAgain: "https://cdn.example.com/cruiser-blue-copy.jpg",
  beigeShoe: "https://cdn.example.com/runner-beige.jpg",
  logoCutout: "https://cdn.example.com/brand-mark.png",
} as const;

const fingerprints = new Map<string, ImageFingerprint>();

beforeAll(async () => {
  const surf = path.join(DEMO, "patagonia/hero-surf.jpg");
  const blueShoe = path.join(DEMO, "allbirds/product-canvas-cruiser.jpg");
  const entries: [string, Buffer | string][] = [
    [URL.surf, surf],
    [URL.surfCrop, await cropOf(surf, { left: 0.1, top: 0.05 })],
    [URL.surfBright, await sharp(surf).modulate({ brightness: 1.08 }).toBuffer()],
    [URL.canoes, path.join(DEMO, "patagonia/lifestyle-canoes.jpg")],
    [URL.climbing, path.join(DEMO, "patagonia/lifestyle-climbing.jpg")],
    [URL.repair, path.join(DEMO, "patagonia/lifestyle-repair.jpg")],
    [URL.blueShoe, blueShoe],
    [URL.blueShoeAgain, await sharp(blueShoe).resize(500).jpeg({ quality: 50 }).toBuffer()],
    [URL.beigeShoe, path.join(DEMO, "allbirds/product-runner-nz-slip-on.jpg")],
    [URL.logoCutout, path.join(DEMO, "allbirds/logo.svg")],
  ];
  for (const [url, input] of entries) fingerprints.set(url, await fingerprintOf(input));
});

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

function rebuild({ sections, sources }: { sections: unknown[]; sources: AgentImageSources }): EmailDocument {
  const store = createStore(createStarterDocument());
  const report = runRebuildEmail({
    store: store as never,
    command: resolveRebuildEmailCommand({ sections: sections as never, dividers: "none" }),
    sources,
    brandTreatment: null,
    dispatchMeta: {},
  });
  expect(report.isApplied).toBe(true);
  return store.getState().doc;
}

function photosOf(doc: EmailDocument): string[] {
  return Object.values(doc).flatMap((block) =>
    block.type === "image" && block.properties.src.startsWith("https://cdn.example.com/")
      ? [block.properties.src]
      : [],
  );
}

const EDITORIAL_EMAIL = [
  { templateId: "hero", params: { headline: "Back in the water", body: "Wetsuits for cold mornings." } },
  {
    templateId: "image-mosaic",
    params: {
      images: [{ alt: "Surfer at dawn" }, { alt: "Board on the sand" }, { alt: "Wax and fins" }],
    },
  },
];

describe("near-duplicate photos in one email", () => {
  it("spreads three shots of one scene out when other photos exist", () => {
    const doc = rebuild({
      sections: EDITORIAL_EMAIL,
      sources: {
        libraryImages: [],
        brandImageUrls: [URL.surf, URL.surfCrop, URL.surfBright, URL.canoes, URL.climbing, URL.repair],
        brandLogoUrl: null,
        imageFingerprints: fingerprints,
      },
    });
    const photos = photosOf(doc);
    expect(photos).toHaveLength(4);
    for (let left = 0; left < photos.length; left += 1) {
      for (let right = left + 1; right < photos.length; right += 1) {
        expect(isLookalike(fingerprints.get(photos[left]!)!, fingerprints.get(photos[right]!)!)).toBe(false);
      }
    }
  });

  it("uses a lookalike only once every other photo is placed", () => {
    const doc = rebuild({
      sections: EDITORIAL_EMAIL,
      sources: {
        libraryImages: [],
        brandImageUrls: [URL.surf, URL.surfCrop, URL.canoes, URL.climbing],
        brandLogoUrl: null,
        imageFingerprints: fingerprints,
      },
    });
    expect(new Set(photosOf(doc))).toEqual(new Set([URL.surf, URL.canoes, URL.climbing, URL.surfCrop]));
  });

  it("treats one photo at two CDN sizes as a repeat even with no fingerprints", () => {
    const small = "https://cdn.example.com/files/beans_600x.jpg";
    const large = "https://cdn.example.com/files/beans_1200x.jpg";
    const doc = rebuild({
      sections: EDITORIAL_EMAIL,
      sources: {
        libraryImages: [],
        brandImageUrls: [small, large, URL.canoes, URL.climbing, URL.repair],
        brandLogoUrl: null,
      },
    });
    const photos = photosOf(doc);
    expect(photos.filter((src) => src === small || src === large)).toHaveLength(1);
  });
});

describe("product sets", () => {
  const PRODUCT_GRID = {
    templateId: "product-grid",
    params: {
      heading: "New colors",
      products: [
        { name: "Cruiser", price: "$98", imageAlt: "Blue cruiser", href: "https://example.com/a" },
        { name: "Runner", price: "$110", imageAlt: "Beige runner", href: "https://example.com/b" },
      ],
    },
  };

  it("lets a product grid show two different shoes on the same backdrop", () => {
    const doc = rebuild({
      sections: [PRODUCT_GRID],
      sources: {
        libraryImages: [],
        brandImageUrls: [URL.blueShoe, URL.beigeShoe, URL.canoes],
        brandLogoUrl: null,
        imageFingerprints: fingerprints,
      },
    });
    expect(photosOf(doc)).toEqual([URL.blueShoe, URL.beigeShoe]);
  });

  it("never shows one shoe photo twice in a product grid when another exists", () => {
    const doc = rebuild({
      sections: [PRODUCT_GRID],
      sources: {
        libraryImages: [],
        brandImageUrls: [URL.blueShoe, URL.blueShoeAgain, URL.beigeShoe],
        brandLogoUrl: null,
        imageFingerprints: fingerprints,
      },
    });
    expect(photosOf(doc)).toEqual([URL.blueShoe, URL.beigeShoe]);
  });

  it("keeps two lookalike shoes apart in editorial slots", () => {
    const doc = rebuild({
      sections: EDITORIAL_EMAIL,
      sources: {
        libraryImages: [],
        brandImageUrls: [URL.blueShoe, URL.beigeShoe, URL.canoes, URL.climbing, URL.repair],
        brandLogoUrl: null,
        imageFingerprints: fingerprints,
      },
    });
    const photos = photosOf(doc);
    expect(photos.includes(URL.blueShoe) && photos.includes(URL.beigeShoe)).toBe(false);
  });
});

function overlayOp(): Extract<Operation, { name: "addSection" }> {
  const template = getSectionTemplate("hero-overlay");
  expect(template).toBeDefined();
  const built = template!.build({
    params: template!.paramsSchema.parse({ headline: "Out on the water", ctaLabel: "Shop", ctaHref: "https://example.com" }),
  });
  return { name: "addSection", section: built.section, children: built.children, index: 0 };
}

function filledOverlay(pool: AgentImagePool): { section: Block; children: readonly Block[] } {
  const [op] = fillOperationImages({ ops: [overlayOp()], pool }).ops;
  if (op?.name !== "addSection") throw new Error("expected an addSection op");
  return { section: op.section, children: op.children ?? [] };
}

function backgroundOf(section: Block): string | undefined {
  return (section.properties as { backgroundImageUrl?: string }).backgroundImageUrl;
}

describe("overlay heroes", () => {
  it("puts a photo under overlay type instead of a grey sample", () => {
    const { section } = filledOverlay({ photos: [URL.surf], logo: null });
    expect(backgroundOf(section)).toBe(URL.surf);
  });

  it("never puts the brand logo or a logo-like image under overlay type", () => {
    const pool: AgentImagePool = {
      photos: [
        "https://cdn.example.com/brand-logo.png",
        "https://cdn.example.com/kit-mark.svg",
        URL.logoCutout,
        "https://cdn.example.com/wordmark-strip.png",
        "https://cdn.example.com/kit-primary.png",
        URL.canoes,
      ],
      logo: "https://cdn.example.com/kit-primary.png",
      logoUrls: ["https://cdn.example.com/kit-primary.png"],
      fingerprints,
      aspects: new Map([["https://cdn.example.com/wordmark-strip.png", 4.2]]),
    };
    expect(backgroundOf(filledOverlay(pool).section)).toBe(URL.canoes);
  });

  it("leaves the sample when every photo is logo-like", () => {
    const { section } = filledOverlay({ photos: ["https://cdn.example.com/brand-logo.png"], logo: null });
    expect(backgroundOf(section)).toMatch(/placehold\.co/);
  });

  it("prefers a photo with nobody under the type, then sets type against a face to one side", () => {
    const centered = filledOverlay({
      photos: [URL.climbing, URL.repair],
      logo: null,
      subjects: new Map([
        [URL.climbing, [{ x: 0.4, y: 0.1, width: 0.2, height: 0.3 }]],
        [URL.repair, [{ x: 0.62, y: 0.15, width: 0.2, height: 0.3 }]],
      ]),
    });
    expect(backgroundOf(centered.section)).toBe(URL.repair);
    expect((centered.section.properties as { backgroundPosition?: string }).backgroundPosition).toBe("center right");
    const aligns = centered.children.flatMap((block) =>
      block.type === "text" ? [block.properties.textAlign] : block.type === "button" ? [block.properties.align] : [],
    );
    expect(aligns.length).toBeGreaterThan(0);
    expect(new Set(aligns)).toEqual(new Set(["left"]));
  });

  it("keeps the type to a column on the free side, beside an empty column over the people", () => {
    const { section, children } = filledOverlay({
      photos: [URL.repair],
      logo: null,
      subjects: new Map([[URL.repair, [{ x: 0.62, y: 0.15, width: 0.2, height: 0.3 }]]]),
    });
    const byId = new Map(children.map((block) => [block.id, block]));
    const [rowId] = section.childrenIds;
    const row = byId.get(rowId!);
    expect(row?.type).toBe("row");
    const [textColumn, gutterColumn] = (row?.childrenIds ?? []).map((id) => byId.get(id)!);
    expect((textColumn!.properties as { widthPercent: number }).widthPercent).toBeLessThanOrEqual(60);
    const textInColumn = textColumn!.childrenIds.map((id) => byId.get(id)!);
    expect(textInColumn.some((block) => block.type === "text")).toBe(true);
    expect(textInColumn.some((block) => block.type === "button")).toBe(true);
    expect(gutterColumn!.childrenIds.every((id) => byId.get(id)?.type === "spacer")).toBe(true);
  });

  it("fills an applied overlay section in place with property updates", () => {
    const op = overlayOp();
    const applied = applyOperations(createStarterDocument(), [op]);
    expect(applied.isOk).toBe(true);
    if (!applied.isOk) return;
    const updates = buildSectionImageFillOps({
      appliedOp: op,
      pool: {
        photos: [URL.repair],
        logo: null,
        subjects: new Map([[URL.repair, [{ x: 0.62, y: 0.15, width: 0.2, height: 0.3 }]]]),
      },
    });
    const result = applyOperations(applied.doc, updates);
    expect(result.isOk).toBe(true);
    if (!result.isOk) return;
    expect(result.doc[op.section.id]?.properties).toMatchObject({
      backgroundImageUrl: URL.repair,
      backgroundPosition: "center right",
    });
    const row = result.doc[result.doc[op.section.id]!.childrenIds[0]!];
    expect(row?.type).toBe("row");
    const textColumn = result.doc[row!.childrenIds[0]!]!;
    expect(textColumn.childrenIds.map((id) => result.doc[id]?.type)).toContain("button");
  });
});

describe("planOverlayPlacement", () => {
  it("keeps centered type when nobody is in the photo", () => {
    expect(planOverlayPlacement([])).toMatchObject({ faceRisk: 0, textAlign: "center" });
  });

  it("flags a face in the middle as under the type", () => {
    expect(planOverlayPlacement([{ x: 0.35, y: 0.2, width: 0.3, height: 0.4 }]).faceRisk).toBe(2);
  });

  it("anchors type to the right when the people are on the left", () => {
    expect(planOverlayPlacement([{ x: 0.05, y: 0.2, width: 0.3, height: 0.5 }])).toEqual({
      faceRisk: 1,
      textAlign: "left",
      textSide: "right",
      backgroundPosition: "center left",
    });
  });
});
