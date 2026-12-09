import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BlockId } from "@flock/email-sdk";

/*
  The image panel's Generate with AI flow, end to end on the client side:
  what it asks the server for, what lands on the block, and what stays
  behind for the panel to offer. The server and the editor store are stubbed;
  the preview store is the real one.
*/

const dispatch = vi.hoisted(() => vi.fn<(operation: unknown) => { isOk: boolean }>(() => ({ isOk: true })));

vi.mock("@/lib/editor-store", () => ({
  useEditorStore: { getState: () => ({ dispatch }) },
}));

const { applyGeneratedImage, runGenerateImageFlow } = await import("./generate-image-flow");
const { useImagePreviewStore } = await import("./image-preview-store");

const blockId = "img_hero" as BlockId;

class InstantImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_value: string) {
    queueMicrotask(() => this.onload?.());
  }
  decode(): Promise<void> {
    return Promise.resolve();
  }
}

function stubServer(response: Response) {
  const fetchSpy = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => response);
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

function sentBody(fetchSpy: ReturnType<typeof stubServer>): Record<string, unknown> {
  return JSON.parse(String(fetchSpy.mock.calls[0]![1]!.body)) as Record<string, unknown>;
}

beforeEach(() => {
  vi.stubGlobal("window", { Image: InstantImage });
  dispatch.mockClear();
  useImagePreviewStore.setState({ previewsByBlockId: {}, resultsByBlockId: {} });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("runGenerateImageFlow", () => {
  it("asks for the chosen count and reference images", async () => {
    const fetchSpy = stubServer(
      Response.json({ images: [{ src: "https://files.example/1.png", alt: "a fox" }], failedCount: 0, remaining: 9 }),
    );
    await runGenerateImageFlow({
      blockId,
      prompt: "a fox",
      count: 3,
      referenceImageUrls: ["https://files.example/ref.png"],
      documentId: "doc_1",
    });
    expect(sentBody(fetchSpy)).toEqual({
      prompt: "a fox",
      count: 3,
      referenceImageUrls: ["https://files.example/ref.png"],
      documentId: "doc_1",
    });
  });

  it("puts the first image on the block in one op and keeps every image as a choice", async () => {
    const images = [
      { src: "https://files.example/1.png", alt: "a fox" },
      { src: "https://files.example/2.png", alt: "a fox" },
      { src: "https://files.example/3.png", alt: "a fox" },
    ];
    stubServer(Response.json({ images, failedCount: 0, remaining: 0 }));
    await runGenerateImageFlow({ blockId, prompt: "a fox", count: 3, referenceImageUrls: [] });

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({
      name: "updateBlockProperties",
      blockId,
      properties: { src: images[0]!.src, alt: "a fox" },
    });
    const state = useImagePreviewStore.getState();
    expect(state.resultsByBlockId[blockId]?.images).toEqual(images);
    expect(state.previewsByBlockId[blockId]).toBeUndefined();
  });

  it("commits nothing and shows the server's words when the run fails", async () => {
    stubServer(
      Response.json({ error: "out_of_credits", message: "You're out of credits for today." }, { status: 429 }),
    );
    await runGenerateImageFlow({ blockId, prompt: "a fox", count: 2, referenceImageUrls: [] });

    expect(dispatch).not.toHaveBeenCalled();
    expect(useImagePreviewStore.getState().previewsByBlockId[blockId]).toEqual({
      status: "error",
      prompt: "a fox",
      message: "You're out of credits for today.",
    });
  });
});

describe("applyGeneratedImage", () => {
  it("swaps a picked choice onto the block as one op", () => {
    applyGeneratedImage({ blockId, image: { src: "https://files.example/2.png", alt: "a fox" } });
    expect(dispatch).toHaveBeenCalledWith({
      name: "updateBlockProperties",
      blockId,
      properties: { src: "https://files.example/2.png", alt: "a fox" },
    });
  });
});
