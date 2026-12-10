import { describe, expect, it, vi } from "vitest";
import { ROOT_BLOCK_ID, type EmailDocument, type ImageBlock } from "@flock/email-sdk";
import { getImageProxyTransform, verifyImageProxySegments } from "./image-proxy-url";
import { applyShapeCropsForDelivery } from "./shape-crops";

const SECRET = "test-secret-that-is-at-least-32-characters-long";
const ORIGIN = "https://flockto.email";
const CONVEX_URL = "https://savory-bass-839.convex.cloud";
const STORED = `${CONVEX_URL}/api/storage/abc-123`;
const DEFAULT_FOCAL = { x: 0.5, y: 0.3 };

function documentWithImage(properties: ImageBlock["properties"]): EmailDocument {
  return {
    [ROOT_BLOCK_ID]: { id: ROOT_BLOCK_ID, type: "root", parentId: null, childrenIds: ["sec_aaaa"], properties: { globals: {} } },
    sec_aaaa: { id: "sec_aaaa", type: "section", parentId: ROOT_BLOCK_ID, childrenIds: ["img_aaaa"], properties: {} },
    img_aaaa: { id: "img_aaaa", type: "image", parentId: "sec_aaaa", childrenIds: [], properties },
  } as EmailDocument;
}

function srcOf(document: EmailDocument): string {
  const block = document.img_aaaa;
  return block.type === "image" ? block.properties.src : "";
}

const OUTSIDE = "https://images.example-cdn.com/portrait.jpg";
const REHOSTED = `${CONVEX_URL}/api/storage/rehosted-1`;

async function deliver(
  properties: ImageBlock["properties"],
  {
    secret = SECRET,
    rehostImage = async () => null,
  }: { secret?: string | null; rehostImage?: (sourceUrl: string) => Promise<string | null> } = {},
): Promise<string> {
  return srcOf(
    await applyShapeCropsForDelivery({
      document: documentWithImage(properties),
      origin: ORIGIN,
      secret,
      convexUrl: CONVEX_URL,
      rehostImage,
    }),
  );
}

function verifiedParamsOf(src: string) {
  const [segment = "", signature = ""] = new URL(src).pathname.replace(/^\/i\//, "").split("/");
  const verified = verifyImageProxySegments({ segment, signature, secret: SECRET });
  if (!verified.isOk) {
    throw new Error("expected a signed proxy URL");
  }
  return verified.params;
}

describe("applyShapeCropsForDelivery", () => {
  it("signs a centred square crop for a circle, sized for the display width", async () => {
    const src = await deliver({ src: STORED, alt: "", width: 140, shape: "circle" });
    expect(src.startsWith(`${ORIGIN}/i/`)).toBe(true);
    const [segment = "", signature = ""] = new URL(src).pathname.replace(/^\/i\//, "").split("/");
    const verified = verifyImageProxySegments({ segment, signature, secret: SECRET });
    expect(verified.isOk).toBe(true);
    if (verified.isOk) {
      expect(verified.params.s).toBe(STORED);
      expect(verified.params.w).toBe(280);
      expect(getImageProxyTransform(verified.params)).toEqual({ kind: "preset", preset: "1:1", focalPoint: DEFAULT_FOCAL });
    }
  });

  it("crops an arch to a 4:5 portrait", async () => {
    const src = await deliver({ src: "https://flockto.email/demo-brands/allbirds/hero.jpg", alt: "", shape: "arch-top" });
    const [segment = "", signature = ""] = new URL(src).pathname.replace(/^\/i\//, "").split("/");
    const verified = verifyImageProxySegments({ segment, signature, secret: SECRET });
    expect(verified.isOk && getImageProxyTransform(verified.params)).toEqual({ kind: "preset", preset: "4:5", focalPoint: DEFAULT_FOCAL });
  });

  it("crops a grid tile to the aspect it asks for, copying an outside image first", async () => {
    const rehostImage = vi.fn(async () => REHOSTED);
    const src = await deliver({ src: OUTSIDE, alt: "", aspect: "4:3" }, { rehostImage });
    expect(rehostImage).toHaveBeenCalledWith(OUTSIDE);
    expect(getImageProxyTransform(verifiedParamsOf(src))).toEqual({ kind: "preset", preset: "4:3", focalPoint: DEFAULT_FOCAL });
  });

  it("signs the image's own focal point, so the crop keeps what the user chose", async () => {
    const src = await deliver({ src: STORED, alt: "", aspect: "4:3", focalPoint: { x: 0.2, y: 0.15 } });
    expect(getImageProxyTransform(verifiedParamsOf(src))).toEqual({
      kind: "preset",
      preset: "4:3",
      focalPoint: { x: 0.2, y: 0.15 },
    });
  });

  it("crops a fill-row image to the ratio the editor measured", async () => {
    const src = await deliver({ src: STORED, alt: "", fillRow: { ratio: 0.6123456 } });
    expect(getImageProxyTransform(verifiedParamsOf(src))).toEqual({ kind: "ratio", ratio: 0.6123, focalPoint: DEFAULT_FOCAL });
  });

  it("leaves a fill-row image whole when it has no neighbouring column to match", async () => {
    expect(await deliver({ src: STORED, alt: "", fillRow: {} })).toBe(STORED);
  });

  it("crops a fill-row image an agent switched on to the row's estimated height, before anyone opens the editor", async () => {
    const document = {
      [ROOT_BLOCK_ID]: { id: ROOT_BLOCK_ID, type: "root", parentId: null, childrenIds: ["sec_aaaa"], properties: { globals: {} } },
      sec_aaaa: { id: "sec_aaaa", type: "section", parentId: ROOT_BLOCK_ID, childrenIds: ["row_aaaa"], properties: {} },
      row_aaaa: { id: "row_aaaa", type: "row", parentId: "sec_aaaa", childrenIds: ["col_left", "col_rght"], properties: {} },
      col_left: { id: "col_left", type: "column", parentId: "row_aaaa", childrenIds: ["txt_left"], properties: { widthPercent: 55 } },
      col_rght: { id: "col_rght", type: "column", parentId: "row_aaaa", childrenIds: ["img_aaaa"], properties: { widthPercent: 45 } },
      txt_left: {
        id: "txt_left",
        type: "text",
        parentId: "col_left",
        childrenIds: [],
        properties: {
          text: {
            type: "doc",
            content: [
              { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Layers built for the long way home" }] },
              { type: "paragraph", content: [{ type: "text", text: "Seams are taped, the hood adjusts with one hand, and the fabric sheds rain for years." }] },
            ],
          },
        },
      },
      img_aaaa: { id: "img_aaaa", type: "image", parentId: "col_rght", childrenIds: [], properties: { src: STORED, alt: "", fillRow: {} } },
    } as EmailDocument;
    const delivered = await applyShapeCropsForDelivery({ document, origin: ORIGIN, secret: SECRET, convexUrl: CONVEX_URL });
    const transform = getImageProxyTransform(verifiedParamsOf(srcOf(delivered)));
    expect(transform.kind).toBe("ratio");
    expect(transform.kind === "ratio" && transform.ratio).toBeGreaterThan(0.25);
    expect(transform.kind === "ratio" && transform.ratio).toBeLessThan(4);
    const stored = document.img_aaaa;
    expect(stored.type === "image" && stored.properties.fillRow).toEqual({});
  });

  it("never replaces a crop the user saved", async () => {
    const crop = { originalSrc: STORED, croppedSrc: `${ORIGIN}/i/mine/sig`, x: 0, y: 0, width: 1, height: 0.5 };
    expect(await deliver({ src: crop.croppedSrc, alt: "", shape: "circle", crop })).toBe(crop.croppedSrc);
  });

  it("leaves unshaped images alone", async () => {
    expect(await deliver({ src: STORED, alt: "" })).toBe(STORED);
  });

  it("copies a shaped outside image into storage and crops the copy", async () => {
    const rehostImage = vi.fn(async () => REHOSTED);
    const src = await deliver({ src: OUTSIDE, alt: "", width: 120, shape: "circle" }, { rehostImage });
    expect(rehostImage).toHaveBeenCalledWith(OUTSIDE);
    expect(src.startsWith(`${ORIGIN}/i/`)).toBe(true);
    const params = verifiedParamsOf(src);
    expect(params.s).toBe(REHOSTED);
    expect(getImageProxyTransform(params)).toEqual({ kind: "preset", preset: "1:1", focalPoint: DEFAULT_FOCAL });
  });

  it("never copies an unshaped outside image", async () => {
    const rehostImage = vi.fn(async () => REHOSTED);
    expect(await deliver({ src: OUTSIDE, alt: "" }, { rehostImage })).toBe(OUTSIDE);
    expect(rehostImage).not.toHaveBeenCalled();
  });

  it("keeps the original src when the copy fails", async () => {
    expect(await deliver({ src: OUTSIDE, alt: "", shape: "circle" }, { rehostImage: async () => null })).toBe(OUTSIDE);
    expect(
      await deliver({ src: OUTSIDE, alt: "", shape: "circle" }, {
        rehostImage: async () => {
          throw new Error("network down");
        },
      }),
    ).toBe(OUTSIDE);
  });

  it("never signs a copy that is not in Flock storage", async () => {
    expect(await deliver({ src: OUTSIDE, alt: "", shape: "circle" }, { rehostImage: async () => "https://evil.example/x.jpg" })).toBe(
      OUTSIDE,
    );
  });

  it("changes nothing, and copies nothing, when the proxy is not configured", async () => {
    const rehostImage = vi.fn(async () => REHOSTED);
    expect(await deliver({ src: STORED, alt: "", shape: "circle" }, { secret: null, rehostImage })).toBe(STORED);
    expect(await deliver({ src: OUTSIDE, alt: "", shape: "circle" }, { secret: null, rehostImage })).toBe(OUTSIDE);
    expect(rehostImage).not.toHaveBeenCalled();
  });
});
