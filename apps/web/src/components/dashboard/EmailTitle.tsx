"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { isPlaceholderEmailTitle, resolveEmailTitle } from "./email-title";

/*
  An email's name in a list that has no preview of its own (Home's recent
  emails). It reads the lead draft only when the stored name is a
  placeholder, so it says the same thing as the card on /emails.
*/
export function EmailTitle({
  canvasId,
  title,
  isTitleDerived,
  createdAtMs,
  sessionId,
}: {
  canvasId: Id<"canvases">;
  title: string;
  isTitleDerived: boolean;
  createdAtMs: number;
  sessionId: string | null;
}) {
  const isPlaceholder = isPlaceholderEmailTitle({ title, isTitleDerived });
  const documents = useQuery(
    api.canvases.getCanvasThumbnailDocuments,
    isPlaceholder && sessionId !== null ? { canvasId, sessionId } : "skip",
  );
  return (
    <>
      {resolveEmailTitle({
        title,
        isTitleDerived,
        createdAtMs,
        leadDocument: documents?.[0]?.doc ?? null,
      })}
    </>
  );
}
