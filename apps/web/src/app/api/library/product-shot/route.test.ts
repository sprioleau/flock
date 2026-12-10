import { beforeEach, describe, expect, it, vi } from "vitest";

const resolveBrandContext = vi.fn();
const createProductShot = vi.fn();

vi.mock("@/app/api/chat/brand-context", () => ({ resolveBrandContext: (...args: unknown[]) => resolveBrandContext(...args) }));
vi.mock("@/lib/product-shot/create-product-shot", () => ({
  createProductShot: (...args: unknown[]) => createProductShot(...args),
}));

const { POST } = await import("./route");

function post(body: unknown): Request {
  return new Request("http://localhost/api/library/product-shot", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /api/library/product-shot", () => {
  beforeEach(() => {
    resolveBrandContext.mockReset();
    createProductShot.mockReset();
  });

  it("makes a wide shot in the brand's style by default and returns the new library URL", async () => {
    const generation = { brandName: "Lumen", colors: [], assets: [], fonts: { heading: "a", body: "b" } };
    resolveBrandContext.mockResolvedValue({ block: "", generation });
    createProductShot.mockResolvedValue({ isOk: true, src: "https://files.example/shot.jpg", alt: "x", styleId: "soft-mesh", width: 1200, height: 800 });

    const response = await POST(post({ sessionId: "s1", url: "https://files.example/a.png", documentId: "doc1" }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ isOk: true, url: "https://files.example/shot.jpg", styleId: "soft-mesh" });
    expect(resolveBrandContext).toHaveBeenCalledWith({ sessionId: "s1", documentId: "doc1" });
    expect(createProductShot).toHaveBeenCalledWith({
      sessionId: "s1",
      sourceUrl: "https://files.example/a.png",
      sizeId: "wide",
      brandGenerationContext: generation,
    });
  });

  it("passes an explicit style and size", async () => {
    resolveBrandContext.mockResolvedValue(null);
    createProductShot.mockResolvedValue({ isOk: true, src: "https://f/x.jpg", alt: "x", styleId: "bold-block", width: 1200, height: 1500 });
    await POST(post({ sessionId: "s1", url: "https://f/a.png", style: "bold-block", size: "portrait" }));
    expect(createProductShot).toHaveBeenCalledWith(
      expect.objectContaining({ styleId: "bold-block", sizeId: "portrait", brandGenerationContext: null }),
    );
  });

  it("rejects bad JSON, unknown styles and extra fields with 400", async () => {
    expect((await POST(post("{nope"))).status).toBe(400);
    expect((await POST(post({ sessionId: "s1", url: "https://f/a.png", style: "neon" }))).status).toBe(400);
    expect((await POST(post({ sessionId: "s1", url: "https://f/a.png", extra: true }))).status).toBe(400);
    expect(createProductShot).not.toHaveBeenCalled();
  });

  it("relays a friendly failure with its status", async () => {
    resolveBrandContext.mockResolvedValue(null);
    createProductShot.mockResolvedValue({ isOk: false, status: 422, message: "We couldn't read that image." });
    const response = await POST(post({ sessionId: "s1", url: "https://f/a.png" }));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ isOk: false, message: "We couldn't read that image." });
  });
});
