import { describe, expect, it } from "vitest";
import { ROOT_BLOCK_ID } from "../schema/ids";
import type { ImageBlock } from "../schema/blocks";
import type { EmailDocument } from "../store/document";
import { estimateFillRowRatios, withEstimatedFillRowRatios } from "./estimate-fill-row";
import { renderToHTML } from "./render-to-html";
import { applyShapeCrops } from "./shape-crop";

function paragraph(text: string) {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

function heading(text: string, level: 1 | 2 | 3 = 1) {
  return { type: "heading", attrs: { level }, content: [{ type: "text", text }] };
}

/*
  A split hero as agents build it: copy in a 55% column, a fill-row photo
  in the 45% column beside it.
*/
function splitHero({
  copy,
  extraLeft = [],
  fillRow = {},
}: {
  copy: unknown[];
  extraLeft?: Record<string, unknown>[];
  fillRow?: ImageBlock["properties"]["fillRow"];
}): EmailDocument {
  const extraBlocks = Object.fromEntries(extraLeft.map((block) => [block.id as string, { ...block, parentId: "col_left", childrenIds: [] }]));
  return {
    [ROOT_BLOCK_ID]: { id: ROOT_BLOCK_ID, type: "root", parentId: null, childrenIds: ["sec_aaaa"], properties: { globals: {} } },
    sec_aaaa: { id: "sec_aaaa", type: "section", parentId: ROOT_BLOCK_ID, childrenIds: ["row_aaaa"], properties: {} },
    row_aaaa: { id: "row_aaaa", type: "row", parentId: "sec_aaaa", childrenIds: ["col_left", "col_rght"], properties: {} },
    col_left: {
      id: "col_left",
      type: "column",
      parentId: "row_aaaa",
      childrenIds: ["txt_left", ...Object.keys(extraBlocks)],
      properties: { widthPercent: 55, verticalAlign: "middle" },
    },
    col_rght: {
      id: "col_rght",
      type: "column",
      parentId: "row_aaaa",
      childrenIds: ["img_rght"],
      properties: { widthPercent: 45, verticalAlign: "middle" },
    },
    txt_left: { id: "txt_left", type: "text", parentId: "col_left", childrenIds: [], properties: { text: { type: "doc", content: copy } } },
    ...extraBlocks,
    img_rght: {
      id: "img_rght",
      type: "image",
      parentId: "col_rght",
      childrenIds: [],
      properties: { src: "https://cdn.test/jacket.jpg", alt: "Jacket", ...(fillRow === undefined ? {} : { fillRow }) },
    },
  } as EmailDocument;
}

const HERO_COPY = [
  heading("Layers built for the long way home"),
  paragraph(
    "Our new trail shell weighs less than a paperback and packs into its own pocket, so it rides along on every hike whether the forecast calls for it or not.",
  ),
  paragraph("Seams are taped, the hood adjusts with one hand, and the fabric is made from recycled nylon that sheds rain for years."),
  paragraph("Members get early access this week, plus free returns on every size and colour."),
];

const SHOP_LINK = { id: "lnk_left", type: "link", properties: { text: "Shop the shell", href: "https://shop.test" } };

function imageOf(document: EmailDocument): ImageBlock {
  const block = document.img_rght;
  if (block?.type !== "image") {
    throw new Error("expected the image");
  }
  return block;
}

describe("estimateFillRowRatios", () => {
  /*
    The reference ratios were measured in Chromium at 600px: the image
    column's fill width over the height the copy column really reaches,
    the same model the editor canvas measures. Re-measured when a filling
    image stopped carrying the leaf's 24px space below it (it now runs to
    the bottom of the row, so the same copy asks for a taller crop), and
    again when level-1 headings grew from 32px to 36px (scaled from a fresh
    Chromium measure of both sizes, whose ratio to the old one held at 1.236
    for both fixtures).
  */
  it("lands within 5% of the measured ratio beside a heading, three paragraphs and a link", () => {
    const measuredRatio = 0.5613;
    const estimate = estimateFillRowRatios(splitHero({ copy: HERO_COPY, extraLeft: [SHOP_LINK] })).get("img_rght");
    expect(estimate).toBeDefined();
    expect(Math.abs((estimate ?? 0) - measuredRatio) / measuredRatio).toBeLessThan(0.05);
  });

  it("lands within 5% of the measured ratio beside a heading, a paragraph and a button", () => {
    const measuredRatio = 0.7773;
    const button = { id: "btn_left", type: "button", properties: { label: "Get started", href: "https://shop.test" } };
    const copy = [
      heading("Ship email your whole team loves"),
      paragraph("Design once, stay on brand everywhere: prebuilt sections, live previews, and themes that restyle everything in one click."),
    ];
    const estimate = estimateFillRowRatios(splitHero({ copy, extraLeft: [button] })).get("img_rght");
    expect(Math.abs((estimate ?? 0) - measuredRatio) / measuredRatio).toBeLessThan(0.05);
  });

  it("crops taller as the copy beside the image grows", () => {
    const shorter = estimateFillRowRatios(splitHero({ copy: HERO_COPY.slice(0, 2) })).get("img_rght") ?? 0;
    const longer = estimateFillRowRatios(splitHero({ copy: HERO_COPY })).get("img_rght") ?? 0;
    expect(longer).toBeLessThan(shorter);
  });

  it("stays inside the schema's bounds", () => {
    const oneLine = estimateFillRowRatios(splitHero({ copy: [paragraph("Hi.")] })).get("img_rght");
    const essay = estimateFillRowRatios(splitHero({ copy: Array.from({ length: 30 }, () => HERO_COPY[1]) })).get("img_rght");
    expect(oneLine).toBe(4);
    expect(essay).toBe(0.25);
  });

  it("never replaces a ratio the editor measured", () => {
    const document = splitHero({ copy: HERO_COPY, fillRow: { ratio: 0.9 } });
    expect(estimateFillRowRatios(document).size).toBe(0);
    expect(withEstimatedFillRowRatios(document)).toBe(document);
  });

  it("leaves an image with no neighbouring content column unestimated", () => {
    const document = splitHero({ copy: HERO_COPY });
    const alone: EmailDocument = {
      ...document,
      row_aaaa: { ...document.row_aaaa, childrenIds: ["col_rght"] },
    } as EmailDocument;
    delete (alone as Record<string, unknown>).col_left;
    delete (alone as Record<string, unknown>).txt_left;
    expect(estimateFillRowRatios(alone).size).toBe(0);
  });

  it("fills the estimate into a copy, leaving the stored document untouched", () => {
    const document = splitHero({ copy: HERO_COPY });
    const estimated = withEstimatedFillRowRatios(document);
    expect(imageOf(estimated).properties.fillRow?.ratio).toBeGreaterThan(0);
    expect(imageOf(document).properties.fillRow).toEqual({});
  });
});

describe("delivering a fill-row image with no measured ratio", () => {
  it("crops the exported image to the estimated height of its row", async () => {
    const html = await renderToHTML(splitHero({ copy: HERO_COPY, extraLeft: [SHOP_LINK] }));
    expect(html).toMatch(/aspect-ratio:0\.\d+/);
    expect(html).toContain("object-fit:cover");
    expect(html).toContain('class="flock-fill-row"');
  });

  it("asks the proxy for a cropped copy at the estimated ratio", () => {
    const document = withEstimatedFillRowRatios(splitHero({ copy: HERO_COPY, extraLeft: [SHOP_LINK] }));
    const requests: { preset: string | null; ratio: number }[] = [];
    const cropped = applyShapeCrops(document, ({ src, preset, ratio }) => {
      requests.push({ preset, ratio });
      return `https://app.test/i/${ratio}/${encodeURIComponent(src)}`;
    });
    expect(requests).toEqual([{ preset: null, ratio: imageOf(document).properties.fillRow?.ratio }]);
    expect(imageOf(cropped).properties.src).toMatch(/^https:\/\/app\.test\/i\/0\.\d+\//);
  });
});
