"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "@/components/ui/toast";
import { RENAME_SAVED_VISIBLE_MS, startRename, type RenameStatus } from "./optimistic-rename";

/*
  Optimistic inline rename, shared by every name field in the app. The new
  name shows the moment the user presses Enter or leaves the field. Once the
  server confirms, status turns "saved" (RenameSavedCheck shows a checkmark
  that fades) and then back to "idle". If the save fails the old name comes
  back and an error toast says so.
*/
export function useOptimisticRename({
  name,
  rename,
}: {
  name: string;
  rename: (name: string) => Promise<unknown>;
}) {
  const [pendingName, setPendingName] = useState<string | null>(null);
  const [status, setStatus] = useState<RenameStatus>("idle");
  const latestRenameRef = useRef(0);

  useEffect(() => {
    if (status !== "saved") {
      return;
    }
    const timeout = window.setTimeout(() => setStatus("idle"), RENAME_SAVED_VISIBLE_MS);
    return () => window.clearTimeout(timeout);
  }, [status]);

  const displayName = pendingName ?? name;

  function commit(nextName: string) {
    const started = startRename({ currentName: displayName, nextName, rename });
    if (started === null) {
      return;
    }
    const renameId = latestRenameRef.current + 1;
    latestRenameRef.current = renameId;
    setPendingName(started.name);
    setStatus("saving");
    void started.settled.then((outcome) => {
      if (latestRenameRef.current !== renameId) {
        return;
      }
      setPendingName(null);
      if (outcome.isSaved) {
        setStatus("saved");
        return;
      }
      setStatus("idle");
      toast.error("Couldn’t rename", { description: `It’s still called ${name}. Try again.` });
    });
  }

  return { displayName, status, commit };
}
