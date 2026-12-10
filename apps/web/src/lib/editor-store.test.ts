import {
  applyOperations,
  buildClearContentOperations,
  createSampleDocument,
  createStarterDocument,
  type EmailDocument,
} from "@flock/email-sdk";
import type { ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { describe, expect, it, vi } from "vitest";
import type { Id } from "@convex/_generated/dataModel";
import {
  acquireEditorStore,
  buildDispatchContext,
  createEditorStore,
  getActiveEditorStore,
  peekEditorStore,
  releaseEditorStore,
  setActiveEditorStore,
  useEditorStore,
} from "./editor-store";
import { ROLLED_BACK_TOAST } from "./rolled-back-save";

const { captureException, toastError } = vi.hoisted(() => ({
  captureException: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock("posthog-js", () => ({ default: { captureException } }));
vi.mock("@/components/ui/toast", () => ({ toast: { error: toastError } }));

/*
  Drafts v2 — the per-document store factory. These tests pin the structural
  guarantees the multi-frame editing seam depends on: instance isolation
  (two stores never share document state), the refcounted per-documentId
  registry, and the active-instance delegation that keeps the historical
  `useEditorStore.getState()/.subscribe()` consumer surface working across
  instance swaps.
*/

const DOCUMENT_A = "doc_factory_a" as Id<"documents">;

describe("createEditorStore isolation", () => {
  it("keeps two instances' documents and overlays fully independent", () => {
    const storeA = createEditorStore();
    const storeB = createEditorStore();
    storeA.getState().applyServerSnapshot({ doc: createStarterDocument(), headVersion: 3 });
    storeB.getState().applyServerSnapshot({ doc: createStarterDocument(), headVersion: 7 });

    const result = storeA.getState().dispatch({
      name: "updateDocumentSettings",
      globals: { emailBackgroundColor: "#112233" },
    });
    expect(result.isOk).toBe(true);

    const readGlobals = (properties: unknown) =>
      (properties as { globals?: { emailBackgroundColor?: string } }).globals;
    const globalsA = readGlobals(storeA.getState().doc.root!.properties);
    const globalsB = readGlobals(storeB.getState().doc.root!.properties);
    expect(globalsA?.emailBackgroundColor).toBe("#112233");
    expect(globalsB?.emailBackgroundColor).toBeUndefined();
    expect(storeA.getState().pendingOps).toHaveLength(1);
    expect(storeB.getState().pendingOps).toHaveLength(0);
    expect(storeA.getState().serverHeadVersion).toBe(3);
    expect(storeB.getState().serverHeadVersion).toBe(7);
  });

  it("keeps selection and viewport per instance", () => {
    const storeA = createEditorStore();
    const storeB = createEditorStore();
    storeA.getState().applyServerSnapshot({ doc: createStarterDocument(), headVersion: 1 });
    storeB.getState().applyServerSnapshot({ doc: createStarterDocument(), headVersion: 1 });

    storeA.getState().selectBlock("root");
    storeA.getState().setViewport("mobile");
    expect(storeA.getState().selectedBlockId).toBe("root");
    expect(storeA.getState().viewport).toBe("mobile");
    expect(storeB.getState().selectedBlockId).toBeNull();
    expect(storeB.getState().viewport).toBe("desktop");
  });

  it("leaves the side by side view when desktop or mobile is picked", () => {
    const store = createEditorStore();
    store.getState().setDualView();
    expect(store.getState().isDualView).toBe(true);
    expect(store.getState().viewport).toBe("desktop");

    store.getState().setViewport("mobile");
    expect(store.getState().isDualView).toBe(false);
    expect(store.getState().viewport).toBe("mobile");
  });

  it("keeps the view choice when dark mode is toggled and drops the selection", () => {
    const store = createEditorStore();
    store.getState().applyServerSnapshot({ doc: createStarterDocument(), headVersion: 1 });
    store.getState().setDualView();
    store.getState().selectBlock("root");

    store.getState().setIsDarkPreview(true);
    expect(store.getState().isDualView).toBe(true);
    expect(store.getState().selectedBlockId).toBeNull();

    store.getState().setIsDarkPreview(false);
    expect(store.getState().isDualView).toBe(true);
  });
});

describe("per-document registry", () => {
  it("caches one instance per documentId and refcounts holders", () => {
    const firstHold = acquireEditorStore(DOCUMENT_A);
    const secondHold = acquireEditorStore(DOCUMENT_A);
    expect(secondHold).toBe(firstHold);

    releaseEditorStore(DOCUMENT_A);
    /*
      One holder remains: still cached.
    */
    expect(peekEditorStore(DOCUMENT_A)).toBe(firstHold);

    releaseEditorStore(DOCUMENT_A);
    /*
      Last holder gone: evicted; the next acquire builds a fresh instance.
    */
    expect(peekEditorStore(DOCUMENT_A)).toBeNull();
    const freshHold = acquireEditorStore(DOCUMENT_A);
    expect(freshHold).not.toBe(firstHold);
    releaseEditorStore(DOCUMENT_A);
  });

  it("ignores a release without a matching acquire", () => {
    expect(() => releaseEditorStore("doc_never_acquired" as Id<"documents">)).not.toThrow();
  });
});

describe("active-instance delegation (the compat surface)", () => {
  it("getState follows the active instance across swaps", () => {
    const storeA = createEditorStore();
    const storeB = createEditorStore();
    storeA.getState().setViewport("mobile");
    storeB.getState().showNotice("only B has a notice");

    setActiveEditorStore(storeA);
    expect(getActiveEditorStore()).toBe(storeA);
    expect(useEditorStore.getState().viewport).toBe("mobile");
    expect(useEditorStore.getState().notice).toBeNull();

    setActiveEditorStore(storeB);
    expect(useEditorStore.getState().viewport).toBe("desktop");
    expect(useEditorStore.getState().notice).toBe("only B has a notice");
  });

  it("subscribe survives an active-instance swap", () => {
    const storeA = createEditorStore();
    const storeB = createEditorStore();
    setActiveEditorStore(storeA);

    const seenNotices: (string | null)[] = [];
    const unsubscribe = useEditorStore.subscribe((state) => {
      seenNotices.push(state.notice);
    });

    storeA.setState({ notice: "from A" });
    setActiveEditorStore(storeB);
    storeB.setState({ notice: "from B" });
    /*
      A is no longer active: its updates must not reach the subscription.
    */
    storeA.setState({ notice: "from A again" });

    expect(seenNotices).toEqual(["from A", "from B"]);
    unsubscribe();
    storeB.setState({ notice: "after unsubscribe" });
    expect(seenNotices).toEqual(["from A", "from B"]);
  });
});

describe("dispatch provenance — who owns the undo", () => {
  /*
    The owner-reported bug in its smallest form. The chat panel overrides
    `authorId` with the chat id so the History panel can say "Agent"; before
    the fix that override also decided whose undo stack the op landed on, so
    the agent's edit landed on NOBODY's and "undo" did nothing. Attribution and
    ownership are now answered separately, and this pins that they stay
    separate — every op this browser dispatches is undoable by the session
    sitting in front of it, whatever name the op wears.
  */
  it("keeps an agent-attributed op on the connected session's undo stack", () => {
    const context = buildDispatchContext({
      sessionAuthorId: "session-a1b2",
      provenance: {
        caller: "tool",
        author: "agent",
        authorId: "chat_7c1d",
        batchId: "batch_9f2a",
        threadId: "chat_7c1d",
      },
    });

    expect(context.authorId).toBe("chat_7c1d");
    expect(context.author).toBe("agent");
    expect(context.undoOwnerId).toBe("session-a1b2");
  });

  /*
    The same lesson as the line above, one field further on. `authorId` is
    self-asserted and callers move it freely; `verifiedCaller` is the server's
    own answer about who is asking, and a browser has no way to establish one —
    so client-supplied provenance cannot carry one in, however it is typed.

    Two things ride on this. The gate: `sendTestEmail` requires a verified
    caller, and a forgeable field would make that requirement decorative. And
    the wire: this context goes straight to Convex as a mutation argument,
    whose validator rejects fields it does not declare — a field that cannot
    get here is a field production cannot receive before its schema does.
  */
  it("drops a verifiedCaller a client caller tried to assert", () => {
    const context = buildDispatchContext({
      sessionAuthorId: "session-a1b2",
      provenance: {
        authorId: "chat_7c1d",
        verifiedCaller: { isVerified: true, ownerId: "somebody_else" },
      },
    });

    expect(context.verifiedCaller).toBeUndefined();
    expect("verifiedCaller" in context).toBe(false);
    expect(context.authorId).toBe("chat_7c1d");
  });

  it("defaults an ordinary UI edit to the session as both author and owner", () => {
    const context = buildDispatchContext({ sessionAuthorId: "session-a1b2" });

    expect(context).toEqual({
      caller: "frontend",
      author: "user",
      authorId: "session-a1b2",
      undoOwnerId: "session-a1b2",
    });
  });
});

/*
  A Convex client whose every mutation stays in flight until the test settles
  it: the shape of production, where one client's mutations run one after
  another and a revert queued behind a clear's ops waits seconds for its turn.
*/
interface InFlightMutation {
  name: string;
  args: Record<string, unknown>;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

function createSlowConvexClient() {
  const inFlight: InFlightMutation[] = [];
  const client = {
    mutation: (reference: FunctionReference<"mutation">, args: Record<string, unknown>) =>
      new Promise((resolve, reject) => {
        inFlight.push({ name: getFunctionName(reference), args, resolve, reject });
      }),
  };
  return { client: client as unknown as ConvexReactClient, inFlight };
}

const DOCUMENT_CLEARED = "doc_clear_undo" as Id<"documents">;
const CLEAR_BATCH_ID = "clear-content:undo-test";

/*
  A connected store with a clear dispatched and still unacknowledged, plus
  the inverse ops the clear surface captured when it ran.
*/
function createClearedStore() {
  const original = createSampleDocument();
  const { client, inFlight } = createSlowConvexClient();
  const store = createEditorStore();
  store.getState().connectDocument({
    convexClient: client,
    documentId: DOCUMENT_CLEARED,
    canvasId: "canvas_clear_undo" as Id<"canvases">,
    authorId: "session-abc",
  });
  store.getState().applyServerSnapshot({ doc: original, headVersion: 10 });
  const operations = buildClearContentOperations(original);
  const planned = applyOperations(original, operations);
  if (!planned.isOk) {
    throw new Error("the sample document should clear cleanly");
  }
  for (const operation of operations) {
    store.getState().dispatch(operation, { batchId: CLEAR_BATCH_ID });
  }
  store.getState().endCoalescing();
  return { store, original, cleared: planned.doc, inverseOps: planned.inverses, inFlight };
}

function findRevertCall(inFlight: InFlightMutation[]): InFlightMutation {
  const revertCall = inFlight.find((call) => call.args.batchId === CLEAR_BATCH_ID);
  if (revertCall === undefined) {
    throw new Error("the revert was never sent to the server");
  }
  return revertCall;
}

describe("revertBatchOptimistically: the undo of a clear", () => {
  it("restores the document at once, before the server answers", () => {
    const { store, original, cleared, inverseOps, inFlight } = createClearedStore();
    expect(store.getState().doc).toEqual(cleared);

    void store.getState().revertBatchOptimistically({ batchId: CLEAR_BATCH_ID, inverseOps });

    expect(store.getState().doc).toEqual(original);
    expect(findRevertCall(inFlight).args).toEqual({
      documentId: DOCUMENT_CLEARED,
      batchId: CLEAR_BATCH_ID,
      authorId: "session-abc",
    });
  });

  it("keeps the restore while the clear's own ops land, then hands over to the server", async () => {
    const { store, original, cleared, inverseOps, inFlight } = createClearedStore();
    const clearCalls = inFlight.slice();
    const revert = store.getState().revertBatchOptimistically({
      batchId: CLEAR_BATCH_ID,
      inverseOps,
    });

    /*
      The clear's ops are acknowledged and the server's snapshot shows the
      cleared email: the restore must survive that rebase.
    */
    const clearedHeadVersion = 10 + clearCalls.length;
    clearCalls.forEach((call, index) => call.resolve({ isOk: true, headVersion: 11 + index }));
    await Promise.resolve();
    store.getState().applyServerSnapshot({ doc: cleared, headVersion: clearedHeadVersion });
    expect(store.getState().doc).toEqual(original);

    /*
      Then the revert lands: applied once, by the server, and nothing is
      left in the overlay to replay on top of it.
    */
    const revertedHeadVersion = clearedHeadVersion + inverseOps.length;
    findRevertCall(inFlight).resolve({
      isOk: true,
      revertedVersions: [],
      appliedVersions: [],
      headVersion: revertedHeadVersion,
    });
    expect(await revert).toEqual({ isOk: true });
    store.getState().applyServerSnapshot({ doc: original, headVersion: revertedHeadVersion });

    expect(store.getState().doc).toEqual(original);
    expect(store.getState().pendingOps).toHaveLength(0);
  });

  it("puts the cleared email back and reports why when the server refuses", async () => {
    const { store, cleared, inverseOps, inFlight } = createClearedStore();
    const revert = store.getState().revertBatchOptimistically({
      batchId: CLEAR_BATCH_ID,
      inverseOps,
    });

    findRevertCall(inFlight).resolve({ isOk: false, reason: "conflict" });

    expect(await revert).toEqual({
      isOk: false,
      message: "Couldn't apply \u2014 a newer change conflicts with it.",
    });
    expect(store.getState().doc).toEqual(cleared);
  });

  it("puts the cleared email back when the connection drops", async () => {
    const { store, cleared, inverseOps, inFlight } = createClearedStore();
    const revert = store.getState().revertBatchOptimistically({
      batchId: CLEAR_BATCH_ID,
      inverseOps,
    });

    findRevertCall(inFlight).reject(new Error("socket closed"));

    expect(await revert).toEqual({ isOk: false, message: "Revert failed (connection error)." });
    expect(store.getState().doc).toEqual(cleared);
  });
});

/*
  A bulk edit (Clear content, an applied suggestion) used to leave as one
  Convex mutation per block. One client's mutations run one after another,
  at roughly 400ms each on production, so a 24-block clear kept the server
  busy for about ten seconds and everything queued behind it (the toast's
  Undo, the first keystroke's sync doc) waited too.
*/
describe("dispatchBatch: one save for a bulk edit", () => {
  function createConnectedStore(doc: EmailDocument = createSampleDocument()) {
    const { client, inFlight } = createSlowConvexClient();
    const store = createEditorStore();
    store.getState().connectDocument({
      convexClient: client,
      documentId: DOCUMENT_CLEARED,
      canvasId: "canvas_batch" as Id<"canvases">,
      authorId: "session-abc",
    });
    store.getState().applyServerSnapshot({ doc, headVersion: 10 });
    return { store, inFlight };
  }

  it("applies every op locally and sends them all in one applyOperations call", () => {
    const original = createSampleDocument();
    const { store, inFlight } = createConnectedStore(original);
    const operations = buildClearContentOperations(original);
    const planned = applyOperations(original, operations);
    expect(operations.length).toBeGreaterThan(1);

    const result = store.getState().dispatchBatch(operations, { batchId: CLEAR_BATCH_ID });

    expect(result.isOk).toBe(true);
    expect(planned.isOk && store.getState().doc).toEqual(planned.isOk && planned.doc);
    expect(inFlight).toHaveLength(1);
    expect(inFlight[0]!.name).toBe("documents:applyOperations");
    expect(inFlight[0]!.args.ops).toEqual(operations);
    expect(inFlight[0]!.args.context).toMatchObject({
      author: "user",
      batchId: CLEAR_BATCH_ID,
      undoOwnerId: "session-abc",
    });
  });

  it("hands over to the server once the one ack and its snapshot arrive", async () => {
    const original = createSampleDocument();
    const { store, inFlight } = createConnectedStore(original);
    const operations = buildClearContentOperations(original);
    store.getState().dispatchBatch(operations, { batchId: CLEAR_BATCH_ID });
    const cleared = store.getState().doc;

    const headVersion = 10 + operations.length;
    inFlight[0]!.resolve({ isOk: true, headVersion });
    await Promise.resolve();
    await Promise.resolve();
    expect(store.getState().pendingOps).toHaveLength(operations.length);
    store.getState().applyServerSnapshot({ doc: cleared, headVersion });

    expect(store.getState().pendingOps).toHaveLength(0);
    expect(store.getState().doc).toEqual(cleared);
  });

  it("rolls the whole batch back and says so when the server rejects it", async () => {
    const original = createSampleDocument();
    const { store, inFlight } = createConnectedStore(original);
    store.getState().dispatchBatch(buildClearContentOperations(original), {
      batchId: CLEAR_BATCH_ID,
    });

    inFlight[0]!.resolve({
      isOk: false,
      failedOperationIndex: 0,
      errors: [{ code: "target_not_found", message: "gone" }],
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(store.getState().doc).toEqual(original);
    expect(store.getState().pendingOps).toHaveLength(0);
    /*
      A plain toast for the person; the server's text goes to telemetry only.
    */
    expect(store.getState().notice).toBeNull();
    expect(toastError).toHaveBeenLastCalledWith(ROLLED_BACK_TOAST.groupTitle, {
      description: ROLLED_BACK_TOAST.groupDescription,
    });
    expect(JSON.stringify(toastError.mock.lastCall)).not.toContain("gone");
    expect(captureException).toHaveBeenLastCalledWith(
      expect.any(Error),
      expect.objectContaining({ source: "editor_save_rolled_back", reason: "rejected", error_message: "gone" }),
    );
  });

  it("shows a plain toast, not the schema dump, when the server rejects one edit", async () => {
    const original = createSampleDocument();
    const { store, inFlight } = createConnectedStore(original);
    const image = Object.values(original).find((block) => block.type === "image");
    expect(image).toBeDefined();
    store.getState().dispatch({
      name: "updateBlockProperties",
      blockId: image!.id,
      properties: { alt: "A changed alt" },
    }, {
      /*
        Agent provenance skips gesture coalescing, so the op is sent at once.
      */
      caller: "tool",
      author: "agent",
      authorId: "chat_rollback",
      batchId: "batch_rollback",
      threadId: "chat_rollback",
    });
    expect(inFlight).toHaveLength(1);

    const schemaDump = `Block "${image!.id}" would not conform to its schema after this operation: properties: Unrecognized key: "shapeCorners"`;
    inFlight[0]!.resolve({
      isOk: false,
      failedOperationIndex: 0,
      errors: [{ code: "schema_violation", message: schemaDump }],
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(store.getState().doc).toEqual(original);
    expect(store.getState().notice).toBeNull();
    expect(toastError).toHaveBeenLastCalledWith(ROLLED_BACK_TOAST.title, {
      description: ROLLED_BACK_TOAST.description,
    });
    expect(captureException).toHaveBeenLastCalledWith(
      expect.any(Error),
      expect.objectContaining({
        reason: "rejected",
        op_names: ["updateBlockProperties"],
        error_message: schemaDump,
      }),
    );
  });

  it("changes nothing and sends nothing when one op in the batch cannot apply", () => {
    const original = createSampleDocument();
    const { store, inFlight } = createConnectedStore(original);

    const result = store.getState().dispatchBatch(
      [
        { name: "updateBlockProperties", blockId: "btn_t9u0", properties: { label: "Go" } },
        { name: "updateBlockProperties", blockId: "btn_missing", properties: { label: "Go" } },
      ],
      { batchId: CLEAR_BATCH_ID },
    );

    expect(result).toMatchObject({ isOk: false, failedOperationIndex: 1 });
    expect(store.getState().doc).toEqual(original);
    expect(inFlight).toHaveLength(0);
  });

  it("still sends agent text edits on their own route, in order around the batched ops", () => {
    const original = createSampleDocument();
    const { store, inFlight } = createConnectedStore(original);
    const textOperation = buildClearContentOperations(original).find(
      (operation) => operation.name === "updateText",
    );
    if (textOperation === undefined) {
      throw new Error("the sample document should have a text block to clear");
    }

    store.getState().dispatchBatch(
      [
        { name: "updateBlockProperties", blockId: "btn_t9u0", properties: { label: "Go" } },
        { name: "updateBlockProperties", blockId: "lnk_b7c8", properties: { text: "More" } },
        textOperation,
        { name: "updateBlockProperties", blockId: "btn_t9u0", properties: { label: "Now" } },
      ],
      { caller: "frontend", author: "agent", authorId: "persona:test", batchId: "persona:x" },
    );

    expect(inFlight.map((call) => call.name)).toEqual([
      "documents:applyOperations",
      "agentText:applyAgentTextEdit",
      "documents:applyOperations",
    ]);
    expect((inFlight[0]!.args.ops as unknown[]).length).toBe(2);
  });

  /*
    A clear's text came from no editor, so the server must also overwrite
    any open sync doc; an ordinary save must never ask for that (and must
    keep the wire shape the deployed server accepts).
  */
  it("asks the server to overwrite live editors only when the batch says so", () => {
    const original = createSampleDocument();
    const { store, inFlight } = createConnectedStore(original);
    const operations = buildClearContentOperations(original);

    store.getState().dispatchBatch(operations, {
      batchId: CLEAR_BATCH_ID,
      shouldForceTextSyncDocs: true,
    });
    store.getState().dispatchBatch(
      [{ name: "updateBlockProperties", blockId: "lnk_b7c8", properties: { text: "One" } }],
      { batchId: "single", shouldForceTextSyncDocs: true },
    );
    store.getState().dispatchBatch(
      [{ name: "updateBlockProperties", blockId: "lnk_b7c8", properties: { text: "Two" } }],
      { batchId: "plain" },
    );
    const textOperation = operations.find((operation) => operation.name === "updateText");
    if (textOperation === undefined) {
      throw new Error("the sample document should have a text block to clear");
    }
    store.getState().dispatch(textOperation);

    expect(inFlight[0]!.args.shouldForceTextSyncDocs).toBe(true);
    expect(inFlight[0]!.args.context).not.toHaveProperty("shouldForceTextSyncDocs");
    expect(inFlight[1]!.args.shouldForceTextSyncDocs).toBe(true);
    for (const call of inFlight.slice(2)) {
      expect(call.args).not.toHaveProperty("shouldForceTextSyncDocs");
    }
  });

  it("settles a held typing gesture before the batch so the server keeps local order", () => {
    const { store, inFlight } = createConnectedStore();
    store.getState().dispatch({
      name: "updateBlockProperties",
      blockId: "btn_t9u0",
      properties: { label: "Typing" },
    });
    expect(inFlight).toHaveLength(0);

    store.getState().dispatchBatch(
      [{ name: "updateBlockProperties", blockId: "lnk_b7c8", properties: { text: "More" } }],
      { batchId: CLEAR_BATCH_ID },
    );

    expect(inFlight.map((call) => (call.args.ops as { blockId: string }[])[0]!.blockId)).toEqual([
      "btn_t9u0",
      "lnk_b7c8",
    ]);
  });
});
