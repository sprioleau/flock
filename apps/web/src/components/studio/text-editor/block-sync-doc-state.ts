/*
  What an opening text editor does with its sync doc snapshot.

  Drafts created since eager seeding (convex/model/textBlockSync.ts,
  createTextBlockSyncDocs) already hold every text block's sync doc, so the
  editor opens straight from the first snapshot and never sends
  ensureBlockDoc: that mutation used to sit in the client's mutation queue on
  every open. A block whose doc is missing (an older draft, or a path that
  missed seeding) still asks for one, and the editor opens when it lands.
*/
export interface BlockSyncDocState {
  isEditorReady: boolean;
  shouldEnsureBlockDoc: boolean;
}

export function getBlockSyncDocState({
  isLoading,
  initialContent,
}: {
  isLoading: boolean;
  initialContent: unknown;
}): BlockSyncDocState {
  if (isLoading) {
    return { isEditorReady: false, shouldEnsureBlockDoc: false };
  }
  const hasSnapshot = initialContent !== null && initialContent !== undefined;
  return { isEditorReady: hasSnapshot, shouldEnsureBlockDoc: !hasSnapshot };
}
