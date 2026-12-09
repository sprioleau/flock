import { describe, expect, it } from "vitest";
import { getBlockSyncDocState } from "./block-sync-doc-state";

/*
  Opening a text block's editor: a draft created since eager seeding already
  has the block's sync doc, so the editor must open the moment the snapshot
  query answers, without sending (or waiting on) ensureBlockDoc. Only a block
  whose doc is genuinely missing (an older draft) asks the server to make one.
*/
describe("getBlockSyncDocState", () => {
  const snapshot = { type: "doc", content: [] };

  it("opens the editor from the first snapshot, without asking for the doc", () => {
    expect(getBlockSyncDocState({ isLoading: false, initialContent: snapshot })).toEqual({
      isEditorReady: true,
      shouldEnsureBlockDoc: false,
    });
  });

  it("asks for the doc only once the snapshot says it is missing", () => {
    expect(getBlockSyncDocState({ isLoading: false, initialContent: null })).toEqual({
      isEditorReady: false,
      shouldEnsureBlockDoc: true,
    });
  });

  it("waits for the snapshot before deciding anything", () => {
    expect(getBlockSyncDocState({ isLoading: true, initialContent: null })).toEqual({
      isEditorReady: false,
      shouldEnsureBlockDoc: false,
    });
  });
});
