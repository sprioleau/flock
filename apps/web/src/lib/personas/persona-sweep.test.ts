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
const toastSuccessMock = vi.hoisted(() => vi.fn());
const liveStoreState = vi.hoisted(() => ({ current: null as null | Record<string, unknown> }));

vi.mock("@/components/ui/toast", () => ({
  toast: { info: toastInfoMock, success: toastSuccessMock },
}));
vi.mock("@/lib/editor-store", () => ({
  peekEditorStore: () =>
    liveStoreState.current === null ? null : { getState: () => liveStoreState.current },
}));
vi.mock("./persona-run-clock", () => ({ recordPersonaRunStart: vi.fn() }));

import {
  SWEEP_ALREADY_RUNNING_MESSAGE,
  formatAllClearMessage,
  requestPersonaSweep,
} from "./persona-sweep";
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
  toastSuccessMock.mockReset();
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
    expect(result).toEqual({ isOk: true, findingCount: 0 });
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

describe("requestPersonaSweep: telling the person the check ran", () => {
  beforeEach(() => {
    setLiveDocument(createDemoDocument());
  });

  it("says all clear, naming how many agents looked, when a pressed check finds nothing", async () => {
    const result = await requestPersonaSweep({
      documentId: DOCUMENT_ID,
      personaSlugs: ["builtin/tone", "builtin/qa", "builtin/date"],
      announcedNames: ["Tone Police", "QA Reviewer", "Date Checker"],
    });
    expect(result).toEqual({ isOk: true, findingCount: 0 });
    expect(toastSuccessMock).toHaveBeenCalledWith("All clear: no suggestions from 3 agents");
  });

  it("names the one agent when the check was filtered to it", async () => {
    await requestPersonaSweep({
      documentId: DOCUMENT_ID,
      personaSlugs: ["builtin/date"],
      announcedNames: ["Date Checker"],
    });
    expect(toastSuccessMock).toHaveBeenCalledWith("All clear: no suggestions from Date Checker");
  });

  it("stays quiet when the check found something (the cards announce themselves)", async () => {
    fetchMock.mockResolvedValue({ json: async () => ({ isOk: true, findings: [{}, {}] }) });
    const result = await requestPersonaSweep({
      documentId: DOCUMENT_ID,
      personaSlugs: ["builtin/date"],
      announcedNames: ["Date Checker"],
    });
    expect(result).toEqual({ isOk: true, findingCount: 2 });
    expect(toastSuccessMock).not.toHaveBeenCalled();
  });

  it("stays quiet for scripted callers that do not announce", async () => {
    await requestPersonaSweep({ documentId: DOCUMENT_ID, personaSlugs: ["builtin/date"] });
    expect(toastSuccessMock).not.toHaveBeenCalled();
  });

  it("never says all clear when the check failed or was skipped", async () => {
    fetchMock.mockResolvedValue({ json: async () => ({ isOk: false, message: "boom" }) });
    await requestPersonaSweep({ documentId: DOCUMENT_ID, personaSlugs: ["builtin/date"], announcedNames: ["Date Checker"] });
    fetchMock.mockResolvedValue({ json: async () => ({ isOk: true, findings: [], skippedReason: "run-in-flight" }) });
    await requestPersonaSweep({ documentId: DOCUMENT_ID, personaSlugs: ["builtin/date"], announcedNames: ["Date Checker"] });
    expect(toastSuccessMock).not.toHaveBeenCalled();
    expect(toastInfoMock).toHaveBeenCalledWith(SWEEP_ALREADY_RUNNING_MESSAGE);
  });

  it("formats the message without an Oxford comma or a list", () => {
    expect(formatAllClearMessage(["Date Checker"])).toBe("All clear: no suggestions from Date Checker");
    expect(formatAllClearMessage(["A", "B"])).toBe("All clear: no suggestions from 2 agents");
  });
});
