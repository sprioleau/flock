import { describe, expect, it } from "vitest";
import { ROOT_BLOCK_ID, type EmailDocument, type ImageBlock } from "@flock/email-sdk";
import { getImageProxyTransform, verifyImageProxySegments } from "./image-proxy-url";
import { applyShapeCropsForDelivery } from "./shape-crops";

const SECRET = "test-secret-that-is-at-least-32-characters-long";
const ORIGIN = "https://flockto.email";
const CONVEX_URL = "https://savory-bass-839.convex.cloud";
const STORED = `${CONVEX_URL}/api/storage/abc-123`;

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

function deliver(properties: ImageBlock["properties"], secret: string | null = SECRET): string {
  return srcOf(applyShapeCropsForDelivery({ document: documentWithImage(properties), origin: ORIGIN, secret, convexUrl: CONVEX_URL }));
}

describe("applyShapeCropsForDelivery", () => {
  it("signs a centred square crop for a circle, sized for the display width", () => {
    const src = deliver({ src: STORED, alt: "", width: 140, shape: "circle" });
    expect(src.startsWith(`${ORIGIN}/i/`)).toBe(true);
    const [segment = "", signature = ""] = new URL(src).pathname.replace(/^\/i\//, "").split("/");
    const verified = verifyImageProxySegments({ segment, signature, secret: SECRET });
    expect(verified.isOk).toBe(true);
    if (verified.isOk) {
      expect(verified.params.s).toBe(STORED);
      expect(verified.params.w).toBe(280);
      expect(getImageProxyTransform(verified.params)).toEqual({ kind: "preset", preset: "1:1" });
    }
  });

  it("crops an arch to a 4:5 portrait", () => {
    const src = deliver({ src: "https://flockto.email/demo-brands/allbirds/hero.jpg", alt: "", shape: "arch-top" });
    const [segment = "", signature = ""] = new URL(src).pathname.replace(/^\/i\//, "").split("/");
    const verified = verifyImageProxySegments({ segment, signature, secret: SECRET });
    expect(verified.isOk && getImageProxyTransform(verified.params)).toEqual({ kind: "preset", preset: "4:5" });
  });

  it("never replaces a crop the user saved", () => {
    const crop = { originalSrc: STORED, croppedSrc: `${ORIGIN}/i/mine/sig`, x: 0, y: 0, width: 1, height: 0.5 };
    expect(deliver({ src: crop.croppedSrc, alt: "", shape: "circle", crop })).toBe(crop.croppedSrc);
  });

  it("leaves unshaped images alone", () => {
    expect(deliver({ src: STORED, alt: "" })).toBe(STORED);
  });

  it("leaves images the proxy may not fetch at their original src", () => {
    expect(deliver({ src: "https://example.com/portrait.jpg", alt: "", shape: "circle" })).toBe("https://example.com/portrait.jpg");
  });

  it("changes nothing when the proxy is not configured", () => {
    expect(deliver({ src: STORED, alt: "", shape: "circle" }, null)).toBe(STORED);
  });
});
