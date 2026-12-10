import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyOperations,
  buildClearContentOperations,
  createDemoDocument,
  createStarterDocument,
  type EmailDocument,
} from "@flock/email-sdk";

/*
  "Check now" on a draft with nothing to review answers with a friendly no-op
  and never calls the route; a real draft still runs.
*/

const toastInfoMock = vi.hoisted(() => vi.fn());
const liveStoreState = vi.hoisted(() => ({ current: null as null | Record<string, unknown> }));

vi.mock("@/components/ui/toast", () => ({ toast: { info: toastInfoMock } }));
vi.mock("@/lib/editor-store", () => ({
  peekEditorStore: () =>
    liveStoreState.current === null ? null : { getState: () => liveStoreState.current },
}));
vi.mock("./persona-run-clock", () => ({ recordPersonaRunStart: vi.fn() }));

import { requestPersonaSweep } from "./persona-sweep";
import { NOTHING_TO_REVIEW_MESSAGE } from "./reviewable-content";

const DOCUMENT_ID = "doc_1";
const fetchMock = vi.fn();

function cleared(): EmailDocument {
  const starter = createStarterDocument();
  const result = applyOperations(starter, buildClearContentOperations(starter));
  if (!result.isOk) {
    throw new Error("clear failed");
  }
  return result.doc;
}

function setLiveDocument(doc: EmailDocument | null): void {
  liveStoreState.current = doc === null ? null : { doc, documentId: DOCUMENT_ID, isDocumentReady: true };
}

beforeEach(() => {
  toastInfoMock.mockReset();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ json: async () => ({ isOk: true, findings: [] }) });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  setLiveDocument(null);
});

describe("requestPersonaSweep: nothing to review yet", () => {
  it("does not run on a cleared draft and says why", async () => {
    setLiveDocument(cleared());
    const result = await requestPersonaSweep({ documentId: DOCUMENT_ID, personaSlugs: ["builtin/qa-reviewer"] });
    expect(result).toEqual({ isOk: true, skippedReason: "no-real-content" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(toastInfoMock).toHaveBeenCalledWith(NOTHING_TO_REVIEW_MESSAGE);
    expect(NOTHING_TO_REVIEW_MESSAGE).toBe("Nothing to review yet: add some content first");
  });

  it("runs on a real draft", async () => {
    setLiveDocument(createDemoDocument());
    const result = await requestPersonaSweep({ documentId: DOCUMENT_ID, personaSlugs: ["builtin/qa-reviewer"] });
    expect(result).toEqual({ isOk: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(toastInfoMock).not.toHaveBeenCalled();
  });

  it("shows the same message when the route (no live store here) finds nothing to review", async () => {
    setLiveDocument(null);
    fetchMock.mockResolvedValue({ json: async () => ({ isOk: true, findings: [], skippedReason: "no-real-content" }) });
    const result = await requestPersonaSweep({ documentId: DOCUMENT_ID, personaSlugs: ["builtin/qa-reviewer"] });
    expect(result).toEqual({ isOk: true, skippedReason: "no-real-content" });
    expect(toastInfoMock).toHaveBeenCalledWith(NOTHING_TO_REVIEW_MESSAGE);
  });
});
