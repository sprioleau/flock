import { describe, expect, test } from "vitest";
import { applyOperations, createDemoDocument, type EmailDocument, type Operation } from "@flock/email-sdk";
import type { UIMessage } from "ai";
import { applyEditScript, describeAppliedOperations, getIsTurnCompleteAfterEdits } from "./apply-edit-script";

function createFakeStore(initialDoc: EmailDocument) {
  const state = {
    storedDoc: initialDoc,
    dispatched: [] as Operation[],
    batchCallCount: 0,
    dispatchBatch(operations: Operation[]) {
      state.batchCallCount += 1;
      const result = applyOperations(state.storedDoc, operations);
      if (!result.isOk) {
        return { isOk: false, failedOperationIndex: result.failedOperationIndex, errors: result.errors };
      }
      state.storedDoc = result.doc;
      state.dispatched.push(...operations);
      return { isOk: true };
    },
  };
  return { getState: () => state, state };
}

describe("applyEditScript", () => {
  test("compiles against the store's document and dispatches every operation", () => {
    const store = createFakeStore(createDemoDocument());
    const result = applyEditScript({
      store,
      input: { script: "set btn_prim borderRadius=0\nremove img_logo" },
      dispatchMeta: {},
    });
    expect(result.isOk).toBe(true);
    expect(store.state.dispatched.map((operation) => operation.name)).toEqual(["updateBlockProperties", "removeBlock"]);
    expect(store.state.storedDoc.img_logo).toBeUndefined();
  });

  /*
    One save per script: each op used to be its own Convex mutation, and one
    client's mutations run one after another.
  */
  test("saves the whole script as one batch", () => {
    const store = createFakeStore(createDemoDocument());
    applyEditScript({
      store,
      input: { script: "set btn_prim borderRadius=0\nremove img_logo" },
      dispatchMeta: {},
    });
    expect(store.state.batchCallCount).toBe(1);
  });

  test("a failing line dispatches nothing at all", () => {
    const store = createFakeStore(createDemoDocument());
    const result = applyEditScript({
      store,
      input: { script: "set btn_prim borderRadius=0\nset nope_1234 label=x" },
      dispatchMeta: {},
    });
    expect(result.isOk).toBe(false);
    expect(store.state.dispatched).toHaveLength(0);
    if (!result.isOk) expect(result.failure.errors[0]!.message).toMatch(/Line 2/);
  });

  test("input without a script string is a retryable failure", () => {
    const result = applyEditScript({ store: createFakeStore(createDemoDocument()), input: {}, dispatchMeta: {} });
    expect(result.isOk === false && result.failure.failureKind).toBe("retryable");
  });
});

function assistant(parts: unknown[]): UIMessage {
  return { id: "m", role: "assistant", parts } as UIMessage;
}

describe("getIsTurnCompleteAfterEdits", () => {
  const editDone = { type: "tool-edit", state: "output-available", toolCallId: "a", input: {}, output: {} };
  test("reply text plus successful edits ends the turn", () => {
    expect(getIsTurnCompleteAfterEdits(assistant([{ type: "step-start" }, { type: "text", text: "Made it black." }, editDone]))).toBe(true);
  });
  test("no reply text yet keeps going", () => {
    expect(getIsTurnCompleteAfterEdits(assistant([{ type: "step-start" }, editDone]))).toBe(false);
  });
  test("a failed edit keeps going so the model can repair it", () => {
    expect(
      getIsTurnCompleteAfterEdits(
        assistant([{ type: "step-start" }, { type: "text", text: "Done" }, { ...editDone, state: "output-error" }]),
      ),
    ).toBe(false);
  });
  test("another tool in the step keeps going", () => {
    expect(
      getIsTurnCompleteAfterEdits(
        assistant([{ type: "step-start" }, { type: "text", text: "On it" }, editDone, { type: "tool-listAssets", state: "output-available" }]),
      ),
    ).toBe(false);
  });
  test("only the last step counts", () => {
    expect(
      getIsTurnCompleteAfterEdits(
        assistant([{ type: "step-start" }, { type: "text", text: "Reading" }, { type: "step-start" }, editDone]),
      ),
    ).toBe(false);
  });
});

describe("describeAppliedOperations", () => {
  test("lists what each change set, so a left-out label change is visible to the model", () => {
    expect(
      describeAppliedOperations([
        { name: "updateBlockProperties", blockId: "btn_1", properties: { backgroundColor: "#dc2626" } },
        { name: "removeBlock", blockId: "txt_2" },
      ] as never),
    ).toEqual(["updateBlockProperties btn_1: backgroundColor=#dc2626", "removeBlock txt_2"]);
  });
});
