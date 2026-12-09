import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConvexReactClient } from "convex/react";
import type { BlockId } from "@flock/email-sdk";

/*
  The image panel's apply-only flow: a run stores nothing, previewing never
  touches the document, Discard leaves nothing behind, and Apply uploads
  exactly the selected image and commits its https URL in one op. The
  server, Convex and the editor store are stubbed; the preview store is the
  real one.
*/

const dispatch = vi.hoisted(() => vi.fn<(operation: unknown) => { isOk: boolean }>(() => ({ isOk: true })));

vi.mock("@/lib/editor-store", () => ({
  useEditorStore: { getState: () => ({ dispatch }) },
}));
vi.mock("@/lib/session", () => ({ getOrCreateSessionId: () => "session_me" }));

const { applyGeneratedImage, discardGeneratedImages, previewGeneratedImage, runGenerateImageFlow } = await import(
  "./generate-image-flow"
);
const { useImagePreviewStore } = await import("./image-preview-store");

const blockId = "img_hero" as BlockId;
const UPLOAD_URL = "https://convex.example/upload";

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

const GENERATED = [
  { base64: "AAAA", mimeType: "image/png", alt: "a fox" },
  { base64: "BBBB", mimeType: "image/jpeg", alt: "a fox" },
];

type FetchCall = { url: string; init?: RequestInit };

function stubNetwork(generateResponse: Response) {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
      calls.push({ url, ...(init === undefined ? {} : { init }) });
      if (url === UPLOAD_URL) {
        return Response.json({ storageId: "storage_1" });
      }
      return generateResponse;
    }),
  );
  return calls;
}

function stubConvex() {
  const mutation = vi.fn<(reference: unknown, args: Record<string, unknown>) => Promise<unknown>>(
    async (_reference, args) => ("storageId" in args ? { url: "https://files.example/kept.png" } : UPLOAD_URL),
  );
  return { client: { mutation } as unknown as ConvexReactClient, mutation };
}

beforeEach(() => {
  vi.stubGlobal("window", { Image: InstantImage, atob: (value: string) => Buffer.from(value, "base64").toString("binary") });
  dispatch.mockClear();
  useImagePreviewStore.setState({ previewsByBlockId: {}, resultsByBlockId: {} });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function generateTwo() {
  const calls = stubNetwork(Response.json({ images: GENERATED, failedCount: 0, remaining: 4 }));
  await runGenerateImageFlow({
    blockId,
    prompt: "a fox",
    count: 2,
    referenceImageUrls: ["https://files.example/ref.png"],
    documentId: "doc_1",
  });
  return calls;
}

describe("runGenerateImageFlow", () => {
  it("asks for the chosen count and reference images", async () => {
    const calls = await generateTwo();
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({
      prompt: "a fox",
      count: 2,
      referenceImageUrls: ["https://files.example/ref.png"],
      documentId: "doc_1",
    });
  });

  it("previews the first image without committing anything to the document", async () => {
    await generateTwo();
    const results = useImagePreviewStore.getState().resultsByBlockId[blockId];
    expect(results?.selectedIndex).toBe(0);
    expect(results?.images[0]?.dataUri).toBe("data:image/png;base64,AAAA");
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("commits nothing and shows the server's words when the run fails", async () => {
    stubNetwork(Response.json({ error: "out_of_credits", message: "You're out of credits for today." }, { status: 429 }));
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
  it("uploads only the selected image, files it in the library and commits its https URL", async () => {
    const calls = await generateTwo();
    previewGeneratedImage({ blockId, index: 1 });
    const { client, mutation } = stubConvex();

    await applyGeneratedImage({ blockId, convexClient: client });

    const uploads = calls.filter((call) => call.url === UPLOAD_URL);
    expect(uploads).toHaveLength(1);
    expect((uploads[0]!.init!.body as Blob).type).toBe("image/jpeg");
    expect(mutation.mock.calls[1]![1]).toMatchObject({ kind: "generated", prompt: "a fox", sessionId: "session_me" });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(dispatch.mock.calls)).not.toContain("data:");
    expect(dispatch).toHaveBeenCalledWith({
      name: "updateBlockProperties",
      blockId,
      properties: { src: "https://files.example/kept.png", alt: "a fox" },
    });
    expect(useImagePreviewStore.getState().resultsByBlockId[blockId]).toBeUndefined();
  });

  it("keeps the previews and commits nothing when the upload fails", async () => {
    await generateTwo();
    const mutation = vi.fn(async () => {
      throw new Error("offline");
    });
    await applyGeneratedImage({ blockId, convexClient: { mutation } as unknown as ConvexReactClient });
    expect(dispatch).not.toHaveBeenCalled();
    expect(useImagePreviewStore.getState().resultsByBlockId[blockId]?.images).toHaveLength(2);
    expect(useImagePreviewStore.getState().previewsByBlockId[blockId]?.status).toBe("error");
  });
});

describe("discardGeneratedImages", () => {
  it("drops the run without storing or committing anything", async () => {
    const calls = await generateTwo();
    discardGeneratedImages({ blockId });
    expect(useImagePreviewStore.getState().resultsByBlockId[blockId]).toBeUndefined();
    expect(calls.some((call) => call.url === UPLOAD_URL)).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
  });
});
