import {
  applyOperation,
  applyOperations,
  buildClearContentOperations,
  checkDocumentIntegrity,
  CLEARED_IMAGE_ALT,
  CLEARED_IMAGE_SRC,
  createSampleDocument,
  createStarterDocument,
  ROOT_BLOCK_ID,
  type EmailDocument,
  type ImageBlock,
  type Operation,
} from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import type { DispatchBatchOptions } from "@/lib/editor-store";
import {
  buildClearContentPlan,
  clearContent,
  createClearContentBatchId,
  CLEAR_CONTENT_BATCH_PREFIX,
  CLEAR_CONTENT_ACTION_LABEL,
  CLEAR_CONTENT_BLURB,
  CLEAR_CONTENT_DONE_DESCRIPTION,
  CLEAR_CONTENT_DONE_MESSAGE,
  CLEAR_CONTENT_FAILED_MESSAGE,
  CLEAR_CONTENT_NOTHING_MESSAGE,
  CLEAR_CONTENT_UNDO_ACTION,
  CLEAR_CONTENT_UNDO_FAILED_MESSAGE,
  type ClearContentStore,
} from "./clear-content-client";

/*
  The clear as the editor performs it: which ops leave, under whose name, and
  what the surface is told afterwards. The SDK's own suite owns WHAT a clear
  does to each block type; this one owns the dispatch contract.
*/

interface RecordedDispatch {
  operation: Operation;
  provenance: DispatchBatchOptions;
}

/*
  A store stub that applies ops for real, so the recorded doc is honest.
*/
function createStoreStub(
  document: EmailDocument = createSampleDocument(),
  options: { failAt?: number } = {},
) {
  const dispatched: RecordedDispatch[] = [];
  let batchCallCount = 0;
  const store: ClearContentStore = {
    doc: document,
    storedDoc: document,
    authorId: "session-abc",
    dispatchBatch: (operations, provenance) => {
      batchCallCount += 1;
      if (options.failAt !== undefined && options.failAt < operations.length) {
        return { isOk: false as const, failedOperationIndex: options.failAt };
      }
      for (const operation of operations) {
        dispatched.push({ operation, provenance });
        const result = applyOperation(store.doc, operation);
        if (result.isOk) {
          store.doc = result.doc;
        }
      }
      return { isOk: true, ops: operations };
    },
  };
  return {
    store,
    dispatched,
    getBatchCallCount: () => batchCallCount,
  };
}

describe("what the user reads", () => {
  const allCopy = [
    CLEAR_CONTENT_ACTION_LABEL,
    CLEAR_CONTENT_BLURB,
    CLEAR_CONTENT_DONE_MESSAGE,
    CLEAR_CONTENT_DONE_DESCRIPTION,
    CLEAR_CONTENT_UNDO_ACTION,
    CLEAR_CONTENT_UNDO_FAILED_MESSAGE,
    CLEAR_CONTENT_NOTHING_MESSAGE,
    CLEAR_CONTENT_FAILED_MESSAGE,
  ];

  it("never leaks an internal operation, property or block-model name", () => {
    for (const line of allCopy) {
      for (const internalName of [
        "updateText",
        "updateBlockProperties",
        "properties",
        "blockId",
        "href",
        "src",
        "globals",
        "role",
        "batch",
        "op",
      ]) {
        expect(line.toLowerCase().split(/\W+/)).not.toContain(internalName.toLowerCase());
      }
    }
  });

  it("tells the person what stayed, since nothing asks before the clear", () => {
    for (const stays of ["layout", "theme", "brand"]) {
      expect(CLEAR_CONTENT_DONE_DESCRIPTION.toLowerCase()).toContain(stays);
    }
  });

  it("follows the UI copy rules: no em-dashes and no Oxford commas", () => {
    for (const line of allCopy) {
      expect(line).not.toContain("\u2014");
      expect(line).not.toMatch(/, and /);
    }
  });
});

describe("createClearContentBatchId", () => {
  it("prefixes the batch so a clear is recognizable in the op log", () => {
    expect(createClearContentBatchId(() => "1234")).toBe(`${CLEAR_CONTENT_BATCH_PREFIX}:1234`);
  });
});

describe("clearContent", () => {
  it("dispatches the SDK's plan, in order, and reports what it did", () => {
    const { store, dispatched } = createStoreStub();
    const expected = buildClearContentOperations(createSampleDocument());
    const outcome = clearContent({ store, batchId: "clear-content:test" });

    expect(outcome).toMatchObject({
      kind: "cleared",
      batchId: "clear-content:test",
      operationCount: expected.length,
    });
    expect(dispatched.map((entry) => entry.operation)).toEqual(expected);
  });

  /*
    The toast's Undo restores on the client at once from these, instead of
    waiting for the server's revert to come back over the wire.
  */
  it("returns the inverse ops that put the email back exactly as it was", () => {
    const original = createSampleDocument();
    const { store } = createStoreStub(original);
    const outcome = clearContent({ store, batchId: "clear-content:test" });
    if (outcome.kind !== "cleared") {
      throw new Error(`expected a clear, got ${outcome.kind}`);
    }

    const restored = applyOperations(store.doc, outcome.inverseOps);
    expect(restored.isOk && restored.doc).toEqual(original);
  });

  it("authors the ops as the human who clicked, under one batch id", () => {
    const { store, dispatched } = createStoreStub();
    clearContent({ store, batchId: "clear-content:test" });

    expect(dispatched.length).toBeGreaterThan(1);
    for (const entry of dispatched) {
      expect(entry.provenance).toEqual({
        caller: "frontend",
        author: "user",
        authorId: "session-abc",
        batchId: "clear-content:test",
        shouldForceTextSyncDocs: true,
      });
    }
  });

  /*
    One save for the whole clear: per-block saves queued about ten seconds
    of server work on production, and Undo and the next edit waited behind it.
  */
  it("dispatches the whole clear as one batch", () => {
    const { store, dispatched, getBatchCallCount } = createStoreStub();
    clearContent({ store, batchId: "clear-content:test" });
    expect(dispatched.length).toBeGreaterThan(1);
    expect(getBatchCallCount()).toBe(1);
  });

  it("leaves a document that still passes the integrity checker", () => {
    const { store } = createStoreStub();
    clearContent({ store, batchId: "clear-content:test" });
    expect(checkDocumentIntegrity(store.doc).isValid).toBe(true);
  });

  it("keeps the theme and the structure the dispatch path saw", () => {
    const original = createSampleDocument();
    const { store } = createStoreStub();
    clearContent({ store, batchId: "clear-content:test" });
    expect(store.doc[ROOT_BLOCK_ID]).toEqual(original[ROOT_BLOCK_ID]);
    expect(Object.keys(store.doc).sort()).toEqual(Object.keys(original).sort());
  });

  it("dispatches nothing on an already-cleared email and says so", () => {
    const { store, dispatched } = createStoreStub();
    clearContent({ store, batchId: "clear-content:first" });
    const dispatchedAfterFirst = dispatched.length;

    const outcome = clearContent({ store, batchId: "clear-content:second" });
    expect(outcome).toEqual({ kind: "nothing-to-clear" });
    expect(dispatched.length).toBe(dispatchedAfterFirst);
  });

  it("dispatches nothing for a document with no content-bearing blocks", () => {
    const structureOnly: EmailDocument = {
      root: { id: "root", type: "root", parentId: null, childrenIds: ["sec_a1b2"], properties: {} },
      sec_a1b2: {
        id: "sec_a1b2",
        type: "section",
        parentId: "root",
        childrenIds: ["spc_a1b2"],
        properties: {},
      },
      spc_a1b2: {
        id: "spc_a1b2",
        type: "spacer",
        parentId: "sec_a1b2",
        childrenIds: [],
        properties: { height: 24 },
      },
    };
    const { store, dispatched } = createStoreStub(structureOnly);
    expect(clearContent({ store, batchId: "clear-content:test" })).toEqual({
      kind: "nothing-to-clear",
    });
    expect(dispatched).toEqual([]);
  });

  it("reports a user-facing failure when a dispatch is rejected", () => {
    const { store } = createStoreStub(createSampleDocument(), { failAt: 2 });
    expect(clearContent({ store, batchId: "clear-content:test" })).toEqual({
      kind: "failed",
      message: CLEAR_CONTENT_FAILED_MESSAGE,
    });
  });

  it("never names an internal operation or property in what the user reads", () => {
    const { store } = createStoreStub();
    const outcome = clearContent({ store, batchId: "clear-content:test" });
    const userFacingText = outcome.kind === "failed" ? outcome.message : CLEAR_CONTENT_FAILED_MESSAGE;
    for (const internalName of [
      "updateText",
      "updateBlockProperties",
      "properties",
      "blockId",
      "href",
      "src",
    ]) {
      expect(userFacingText).not.toContain(internalName);
    }
  });
});

/*
  Owner report (production, Allbirds): Clear content on a draft whose header
  showed the brand's logo put a "600 x 400" grey box there instead. Header
  templates and the starter email write the logo WITHOUT `role: "logo"`
  (alt "<Brand> logo" only), so the SDK's plan treated it as a photo.
*/
describe("Clear content and the brand logo", () => {
  const BRAND_LOGO = { src: "https://cdn.example.com/allbirds-logo.png", alt: "Allbirds logo" };
  const LOGO_ID = "img_lg01";

  /*
    The starter email: its header logo is unmarked, like every header the
    agent or the gallery builds.
  */
  function createDraftWithHeaderLogo(
    logo: Partial<ImageBlock["properties"]> = {},
  ): EmailDocument {
    const doc = createStarterDocument();
    const block = doc[LOGO_ID];
    if (block?.type !== "image") {
      throw new Error("the starter email should open on a header logo");
    }
    doc[LOGO_ID] = {
      ...block,
      properties: {
        ...block.properties,
        src: "https://cdn.example.com/allbirds-logo-from-the-agent.png",
        alt: "Allbirds logo",
        ...logo,
      },
    };
    return doc;
  }

  function getImage(doc: EmailDocument, blockId: string): ImageBlock {
    const block = doc[blockId];
    if (block?.type !== "image") {
      throw new Error(`${blockId} is not an image`);
    }
    return block;
  }

  function getOtherImageIds(doc: EmailDocument): string[] {
    return Object.values(doc)
      .filter((block) => block.type === "image" && block.id !== LOGO_ID)
      .map((block) => block.id);
  }

  it("puts the brand kit's logo in an unmarked header logo and marks it as the logo", () => {
    const { store } = createStoreStub(createDraftWithHeaderLogo());
    clearContent({ store, batchId: "clear-content:test", brandLogo: BRAND_LOGO });

    expect(getImage(store.doc, LOGO_ID).properties).toMatchObject({
      src: BRAND_LOGO.src,
      alt: BRAND_LOGO.alt,
      role: "logo",
      width: 140,
      align: "left",
    });
    expect(checkDocumentIntegrity(store.doc).isValid).toBe(true);
  });

  it("puts the brand kit's logo in a marked logo that is still a sample", () => {
    const { store } = createStoreStub(
      createDraftWithHeaderLogo({ src: "https://placehold.co/280x80.png", role: "logo" }),
    );
    clearContent({ store, batchId: "clear-content:test", brandLogo: BRAND_LOGO });
    expect(getImage(store.doc, LOGO_ID).properties).toMatchObject({
      src: BRAND_LOGO.src,
      alt: BRAND_LOGO.alt,
      role: "logo",
    });
  });

  it("leaves a marked logo that already shows a real picture exactly as it is", () => {
    const original = createDraftWithHeaderLogo({ role: "logo" });
    const { store, dispatched } = createStoreStub(original);
    clearContent({ store, batchId: "clear-content:test", brandLogo: BRAND_LOGO });
    expect(store.doc[LOGO_ID]).toEqual(original[LOGO_ID]);
    expect(dispatched.some((entry) => "blockId" in entry.operation && entry.operation.blockId === LOGO_ID)).toBe(false);
  });

  it("still turns every other image into a placeholder", () => {
    const { store } = createStoreStub(createDraftWithHeaderLogo());
    clearContent({ store, batchId: "clear-content:test", brandLogo: BRAND_LOGO });
    const otherImageIds = getOtherImageIds(store.doc);
    expect(otherImageIds.length).toBeGreaterThan(0);
    for (const blockId of otherImageIds) {
      expect(getImage(store.doc, blockId).properties).toMatchObject({
        src: CLEARED_IMAGE_SRC,
        alt: CLEARED_IMAGE_ALT,
      });
    }
  });

  it("keeps today's behaviour when the brand kit has no logo", () => {
    const doc = createDraftWithHeaderLogo();
    expect(buildClearContentPlan({ doc, brandLogo: null })).toEqual(buildClearContentOperations(doc));
    const { store } = createStoreStub(doc);
    clearContent({ store, batchId: "clear-content:test", brandLogo: null });
    expect(getImage(store.doc, LOGO_ID).properties).toMatchObject({
      src: CLEARED_IMAGE_SRC,
      alt: CLEARED_IMAGE_ALT,
    });
  });

  it("keeps the plan in reading order, the logo first", () => {
    const doc = createDraftWithHeaderLogo();
    const plan = buildClearContentPlan({ doc, brandLogo: BRAND_LOGO });
    const sdkPlan = buildClearContentOperations(doc);
    expect(plan.length).toBe(sdkPlan.length);
    expect(plan[0]).toEqual({
      name: "updateBlockProperties",
      blockId: LOGO_ID,
      properties: { src: BRAND_LOGO.src, alt: BRAND_LOGO.alt, role: "logo" },
    });
    expect(plan.slice(1)).toEqual(sdkPlan.filter((operation) => !("blockId" in operation && operation.blockId === LOGO_ID)));
  });

  it("has nothing left to clear the second time", () => {
    const { store } = createStoreStub(createDraftWithHeaderLogo());
    clearContent({ store, batchId: "clear-content:first", brandLogo: BRAND_LOGO });
    expect(clearContent({ store, batchId: "clear-content:second", brandLogo: BRAND_LOGO })).toEqual({
      kind: "nothing-to-clear",
    });
  });

  it("Undo puts the original logo back, marker and all", () => {
    const original = createDraftWithHeaderLogo();
    const { store } = createStoreStub(original);
    const outcome = clearContent({ store, batchId: "clear-content:test", brandLogo: BRAND_LOGO });
    if (outcome.kind !== "cleared") {
      throw new Error(`expected a clear, got ${outcome.kind}`);
    }
    const restored = applyOperations(store.doc, outcome.inverseOps);
    expect(restored.isOk && restored.doc).toEqual(original);
  });
});
