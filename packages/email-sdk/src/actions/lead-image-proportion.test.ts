import { describe, expect, it } from "vitest";
import type { Operation } from "../operations/ops";
import { renderToHTML } from "../render/render-to-html";
import { applyOperations } from "../operations/apply";
import type { ImageBlock } from "../schema/blocks";
import { createEmptyDocument } from "../store/document";
import { buildComposedDrafts, resolveCreateDraftCommand, type DraftSectionPlan } from "./compose-draft";
import { keepLeadImageProportion } from "./lead-image-proportion";

/*
  Batch 02, Rancho Gordo A: the lead photo was a 1920 by 492 site banner,
  shown whole at full width, so the hero read as a thin letterbox strip.
*/

const BANNER = "https://cdn.example.com/banner.jpg";
const PHOTO = "https://cdn.example.com/photo.jpg";
const SITE = "https://shop.example.com";

function createSeededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

function composeOps(sections: DraftSectionPlan[], seed = 3): Operation[] {
  const [draft] = buildComposedDrafts({
    sourceDoc: createEmptyDocument(),
    command: resolveCreateDraftCommand({ drafts: [{ sections, dividers: "none" }] }),
    shouldCarryOverSourceCopy: false,
    random: createSeededRandom(seed),
  });
  return draft!.ops;
}

const header: DraftSectionPlan = { templateId: "header", params: { brandName: "Rancho", navLinks: [] } };
const footer: DraftSectionPlan = { templateId: "footer", params: { companyName: "Rancho" } };

function heroWith(imageSrc: string): DraftSectionPlan {
  return {
    templateId: "hero",
    params: {
      headline: "Heirloom beans",
      body: "Worth the trouble.",
      imageAlt: "Beans",
      imageSrc,
      ctaLabel: "Shop beans",
      ctaHref: SITE,
    },
  };
}

function imagesBySrc(ops: Operation[], src: string): ImageBlock[] {
  const applied = applyOperations(createEmptyDocument(), ops);
  if (!applied.isOk) {
    throw new Error(JSON.stringify(applied.errors));
  }
  return Object.values(applied.doc).filter(
    (block): block is ImageBlock => block.type === "image" && block.properties.src === src,
  );
}

describe("the lead photo keeps a sensible proportion", () => {
  it("crops a banner-shaped lead photo to a hero proportion", () => {
    const ops = keepLeadImageProportion({
      ops: composeOps([header, heroWith(BANNER), footer]),
      imageAspects: new Map([[BANNER, 1920 / 492]]),
    });
    const [lead] = imagesBySrc(ops, BANNER);
    expect(lead?.properties.aspect).toBe("16:9");
  });

  it("renders the cropped lead no shorter than 0.4 of its width", async () => {
    const ops = keepLeadImageProportion({
      ops: composeOps([header, heroWith(BANNER), footer]),
      imageAspects: new Map([[BANNER, 1920 / 492]]),
    });
    const applied = applyOperations(createEmptyDocument(), ops);
    if (!applied.isOk) {
      throw new Error("not applied");
    }
    const html = await renderToHTML(applied.doc);
    const style = new RegExp(`<img[^>]*src="${BANNER}"[^>]*style="([^"]*)"`).exec(html)?.[1] ?? "";
    const ratio = Number(/aspect-ratio:\s*([\d.]+)/.exec(style)?.[1]);
    expect(1 / ratio).toBeGreaterThanOrEqual(0.4);
  });

  it("leaves a lead photo that already has a hero proportion whole", () => {
    const ops = keepLeadImageProportion({
      ops: composeOps([header, heroWith(PHOTO), footer]),
      imageAspects: new Map([[PHOTO, 3 / 2]]),
    });
    expect(imagesBySrc(ops, PHOTO)[0]?.properties.aspect).toBeUndefined();
  });

  it("leaves a photo whose proportion is unknown whole", () => {
    const ops = keepLeadImageProportion({ ops: composeOps([header, heroWith(BANNER), footer]), imageAspects: new Map() });
    expect(imagesBySrc(ops, BANNER)[0]?.properties.aspect).toBeUndefined();
  });

  it("touches only the lead, not a banner further down the email", () => {
    /*
      A second full-width photo section, taken from another composition so
      the rhythm rule does not re-cut it.
    */
    const later = composeOps([heroWith(BANNER)], 97).find((op) => op.name === "addSection")!;
    const leadOps = composeOps([header, heroWith(PHOTO), footer]);
    let documentIndex = 0;
    const withLater = [...leadOps.slice(0, -1), later, leadOps[leadOps.length - 1]!].map((op) => {
      if (op.name !== "addSection") {
        return op;
      }
      documentIndex += 1;
      return { ...op, index: documentIndex - 1 };
    });
    const ops = keepLeadImageProportion({
      ops: withLater,
      imageAspects: new Map([
        [PHOTO, 3 / 2],
        [BANNER, 1920 / 492],
      ]),
    });
    const banners = imagesBySrc(ops, BANNER);
    expect(banners.length).toBeGreaterThan(0);
    expect(banners.every((image) => image.properties.aspect === undefined)).toBe(true);
  });

  it("refuses the banner crop when no 16:9 window keeps the text baked into the photo", () => {
    /*
      A 1920 by 492 sale banner whose headline runs nearly edge to edge: any
      16:9 window cuts its ends.
    */
    const ops = keepLeadImageProportion({
      ops: composeOps([header, heroWith(BANNER), footer]),
      imageAspects: new Map([[BANNER, 1920 / 492]]),
      safeZones: new Map([
        [
          BANNER,
          {
            width: 1920,
            height: 492,
            regions: { text: [{ x: 0.08, y: 0.3, width: 0.84, height: 0.35 }], faces: [], logo: [], subject: [] },
          },
        ],
      ]),
    });
    expect(imagesBySrc(ops, BANNER)[0]?.properties.aspect).toBeUndefined();
  });

  it("slides the banner crop to keep text that sits to one side", () => {
    const ops = keepLeadImageProportion({
      ops: composeOps([header, heroWith(BANNER), footer]),
      imageAspects: new Map([[BANNER, 1920 / 492]]),
      safeZones: new Map([
        [
          BANNER,
          {
            width: 1920,
            height: 492,
            regions: { text: [{ x: 0.04, y: 0.3, width: 0.25, height: 0.3 }], faces: [], logo: [], subject: [] },
          },
        ],
      ]),
    });
    const [lead] = imagesBySrc(ops, BANNER);
    expect(lead?.properties.aspect).toBe("16:9");
    /*
      The 16:9 window is about 0.46 of the width: centred (0.5) it would start
      at 0.27 and cut the text, so it slides to the left edge.
    */
    expect(lead?.properties.focalPoint?.x).toBeLessThan(0.3);
  });
});
