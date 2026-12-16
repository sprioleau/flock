import {
  applyOperations,
  getComponentInstance,
  getExpandedBlockOrigins,
  type EmailDocument,
  type Operation,
  type TextDoc,
} from "@flock/email-sdk";
import type { ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { describe, expect, it, vi } from "vitest";
import type { Id } from "@convex/_generated/dataModel";
import { buildInstancesDocument } from "./bench/component-fixture";
import { createEditorStore, toStoredSelectionId } from "./editor-store";

vi.mock("posthog-js", () => ({ default: { captureException: vi.fn() } }));
vi.mock("@/components/ui/toast", () => ({ toast: { error: vi.fn() } }));

/*
  Component instances in the editor: the canvas shows every instance as the
  ordinary blocks it renders, and an edit there is saved in the stored
  form. These pin what the person sees and what reaches Convex.
*/

interface SentMutation {
  name: string;
  args: { ops?: Operation[] };
}

function createConnectedStore(doc: EmailDocument) {
  const sent: SentMutation[] = [];
  const client = {
    mutation: (reference: FunctionReference<"mutation">, args: SentMutation["args"]) => {
      sent.push({ name: getFunctionName(reference), args });
      return new Promise(() => {});
    },
  } as unknown as ConvexReactClient;
  const store = createEditorStore();
  store.getState().connectDocument({
    convexClient: client,
    documentId: "doc_components" as Id<"documents">,
    canvasId: "canvas_components" as Id<"canvases">,
    authorId: "session_components",
  });
  store.getState().applyServerSnapshot({ doc, headVersion: 1 });
  return { store, sent };
}

function expandedIdOf({ doc, instanceId, childId }: { doc: EmailDocument; instanceId: string; childId: string }): string {
  const entry = [...getExpandedBlockOrigins(doc)].find(
    ([, origin]) => origin.instanceId === instanceId && origin.childId === childId,
  );
  if (entry === undefined) throw new Error(`no expanded ${childId} in ${instanceId}`);
  return entry[0];
}

function heading(words: string): TextDoc {
  return {
    type: "doc",
    content: [{ type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: words }] }],
  } as TextDoc;
}

describe("component instances in the editor store", () => {
  it("shows every instance expanded, never as an empty section", () => {
    const stored = buildInstancesDocument();
    const { store } = createConnectedStore(stored);
    const { doc, storedDoc } = store.getState();

    expect(storedDoc).toBe(stored);
    expect(stored.sec_pr02!.childrenIds).toEqual([]);
    expect(doc.sec_pr02!.childrenIds.length).toBeGreaterThan(0);
    for (const childId of doc.sec_pr02!.childrenIds) expect(doc[childId]).toBeDefined();
  });

  it("saves a heading edit in one instance as an override on that instance only", () => {
    const stored = buildInstancesDocument();
    const { store, sent } = createConnectedStore(stored);
    const headingId = expandedIdOf({ doc: stored, instanceId: "sec_pr02", childId: "txt_a001" });
    const otherHeadingId = expandedIdOf({ doc: stored, instanceId: "sec_pr03", childId: "txt_a001" });
    const otherBefore = store.getState().doc[otherHeadingId];

    store.getState().selectBlock(headingId);
    const result = store.getState().dispatch({ name: "updateText", blockId: headingId, text: heading("Kenya AA, back") });

    expect(result.isOk).toBe(true);
    const state = store.getState();
    expect((state.doc[headingId]!.properties as { text?: unknown }).text).toEqual(heading("Kenya AA, back"));
    expect(state.doc[otherHeadingId]).toBe(otherBefore);
    expect(getComponentInstance(state.storedDoc.sec_pr02)!.overrides.txt_a001).toEqual({ text: heading("Kenya AA, back") });
    expect(state.selectedBlockId).toBe(headingId);
    expect(sent.map((mutation) => mutation.args.ops)).toEqual([
      [{ name: "setInstanceOverride", blockId: "sec_pr02", childId: "txt_a001", properties: { text: heading("Kenya AA, back") } }],
    ]);
  });

  it("detaches an instance and applies a layout edit in one save, keeping the selection", () => {
    const stored = buildInstancesDocument();
    const { store, sent } = createConnectedStore(stored);
    const imageId = expandedIdOf({ doc: stored, instanceId: "sec_st02", childId: "img_st01" });
    store.getState().selectBlock(imageId);

    const result = store.getState().dispatch({ name: "updateBlockProperties", blockId: imageId, properties: { width: 200 } });
    store.getState().endCoalescing();

    expect(result.isOk).toBe(true);
    const state = store.getState();
    expect(getComponentInstance(state.storedDoc.sec_st02)).toBeUndefined();
    expect(state.storedDoc[imageId]!.properties).toMatchObject({ width: 200 });
    expect(state.selectedBlockId).toBe(imageId);
    const savedOps = sent.flatMap((mutation) => mutation.args.ops ?? []);
    expect(savedOps.map((op) => op.name)).toEqual(["replaceSection"]);
    /*
      Undo replays the one saved op's inverse and gets the instance back.
    */
    const applied = applyOperations(stored, savedOps);
    const undone = applied.isOk && applyOperations(applied.doc, applied.inverses);
    expect(undone && undone.isOk && undone.doc).toEqual(stored);
  });

  it("sends the agent the stored document's id for a selection inside an instance", () => {
    const stored = buildInstancesDocument();
    const headingId = expandedIdOf({ doc: stored, instanceId: "sec_pr02", childId: "txt_a001" });
    expect(toStoredSelectionId({ storedDoc: stored, blockId: headingId })).toBe("sec_pr02");
    expect(toStoredSelectionId({ storedDoc: stored, blockId: "sec_head" })).toBe("sec_head");
    expect(toStoredSelectionId({ storedDoc: stored, blockId: null })).toBeNull();
  });
});
