"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useEditorStore } from "@/lib/editor-store";
import {
  persistDismissedBrandToken,
  readDismissedBrandToken,
  subscribeToBrandDismissals,
} from "./brand-pill-dismissals";
import { getPendingBrandUpdates, type PendingBrandUpdates } from "./brand-updates";

/*
  The canvas's pending brand updates plus the two things you can do about
  them: apply (one revertable history batch per draft, through
  applyBrandToDocuments) or dismiss (this client, this kit revision).

  One hook behind every brand update signal, so the draft dots and the
  toolbar dot share a single subscription shape, a single dismissal store
  and a single apply path.
*/
export function useBrandUpdates() {
  const canvasId = useEditorStore((state) => state.canvasId);
  const sessionId = useEditorStore((state) => state.authorId);
  const status = useQuery(
    api.brandKits.getCanvasBrandStatus,
    canvasId !== null ? { canvasId } : "skip",
  );
  const applyBrandToDocuments = useMutation(api.brandKits.applyBrandToDocuments);
  const [busyDocumentIds, setBusyDocumentIds] = useState<readonly Id<"documents">[] | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const drafts = status?.drafts ?? [];
  /*
    localStorage as an external store. The snapshot is every draft's dismissed
    token joined into one string, so it compares by value and React only
    re-renders when a dismissal actually changes (SSR: nothing dismissed).
  */
  const draftIdsKey = drafts.map((draft) => draft.documentId).join(",");
  useSyncExternalStore(
    subscribeToBrandDismissals,
    () =>
      draftIdsKey
        .split(",")
        .map((documentId) => readDismissedBrandToken(documentId) ?? "")
        .join("|"),
    () => "",
  );

  const pending: PendingBrandUpdates<Id<"documents">> | null = getPendingBrandUpdates({
    binding: status?.binding ?? null,
    drafts,
    readDismissedToken: readDismissedBrandToken,
  });

  const apply = useCallback(
    async (documentIds: readonly Id<"documents">[]): Promise<boolean> => {
      if (canvasId === null || sessionId === null || documentIds.length === 0) {
        return false;
      }
      setBusyDocumentIds(documentIds);
      setErrorMessage(null);
      try {
        await applyBrandToDocuments({ canvasId, documentIds: [...documentIds], sessionId });
        return true;
      } catch (error: unknown) {
        setErrorMessage(
          error instanceof ConvexError
            ? String(error.data)
            : "Couldn't update right now. Try again.",
        );
        return false;
      } finally {
        setBusyDocumentIds(null);
      }
    },
    [applyBrandToDocuments, canvasId, sessionId],
  );

  const dismiss = useCallback(
    (documentIds: readonly Id<"documents">[]) => {
      if (pending === null) {
        return;
      }
      for (const documentId of documentIds) {
        persistDismissedBrandToken({ documentId, token: pending.token });
      }
    },
    [pending],
  );

  return { pending, apply, dismiss, busyDocumentIds, errorMessage };
}
