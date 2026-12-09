import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ROOT_BLOCK_ID, type EmailDocument, type ImageBlock } from "@flock/email-sdk";
const { isAuthenticatedSafely, rehostOutsideImage } = vi.hoisted(() => ({
  isAuthenticatedSafely: vi.fn(async () => true),
  rehostOutsideImage: vi.fn(async () => null),
}));
vi.mock("@/lib/auth/auth-server", () => ({ isAuthenticatedSafely }));
vi.mock("@/lib/image-proxy/rehost-outside-image", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/image-proxy/rehost-outside-image")>()),
  rehostOutsideImage,
}));

import { POST } from "./route";
import type { RenderResponseBody } from "./contract";

/*
  The export dialog's HTML is what people paste into their email service,
  so it is where a shaped image must arrive already cropped.
*/

const STORED = "https://savory-bass-839.convex.cloud/api/storage/abc-123";

function documentWithImage(properties: ImageBlock["properties"]): EmailDocument {
  return {
    [ROOT_BLOCK_ID]: { id: ROOT_BLOCK_ID, type: "root", parentId: null, childrenIds: ["sec_aaaa"], properties: { globals: {} } },
    sec_aaaa: { id: "sec_aaaa", type: "section", parentId: ROOT_BLOCK_ID, childrenIds: ["img_aaaa"], properties: {} },
    img_aaaa: { id: "img_aaaa", type: "image", parentId: "sec_aaaa", childrenIds: [], properties },
  } as EmailDocument;
}

async function renderHtml(document: EmailDocument): Promise<string> {
  const response = await POST(
    new Request("https://app.test/api/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ document }),
    }),
  );
  expect(response.status).toBe(200);
  return ((await response.json()) as RenderResponseBody).html;
}

describe("POST /api/render", () => {
  beforeEach(() => {
    vi.stubEnv("IMAGE_PROXY_SECRET", "test-secret-that-is-at-least-32-characters-long");
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://savory-bass-839.convex.cloud");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("exports a circle pointing at its signed square crop on this origin", async () => {
    const html = await renderHtml(documentWithImage({ src: STORED, alt: "Portrait", width: 140, shape: "circle" }));
    expect(html).toMatch(/src="https:\/\/app\.test\/i\/[^"/]+\/[^"]+"/);
    expect(html).not.toContain(STORED);
  });

  it("exports an unshaped image at its own src", async () => {
    const html = await renderHtml(documentWithImage({ src: STORED, alt: "Photo", width: 140 }));
    expect(html).toContain(`src="${STORED}"`);
  });

  it("copies an outside shaped image only for a caller with a session", async () => {
    const outside = documentWithImage({ src: "https://images.example.com/portrait.jpg", alt: "Portrait", width: 140, shape: "circle" });
    isAuthenticatedSafely.mockResolvedValueOnce(false);
    await renderHtml(outside);
    expect(rehostOutsideImage).not.toHaveBeenCalled();
    await renderHtml(outside);
    expect(rehostOutsideImage).toHaveBeenCalledTimes(1);
  });
});
