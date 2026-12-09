"use client";

import { useEffect, useMemo } from "react";
import { useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { useEditorStore } from "@/lib/editor-store";
import { useConfirmedBrandLogo } from "../brand-kit/useConfirmedBrandLogo";
import {
  buildPreviewImagePool,
  EMPTY_PREVIEW_IMAGE_POOL,
  getPreviewImagePoolKey,
  parsePreviewImagePoolKey,
  type PreviewImagePool,
} from "./preview-image-fill";

/*
  The pool the gallery last rendered with, for the click and drop inserts:
  they run in event handlers outside the gallery's render (the drop handler
  lives in the studio-wide DndContext), and must place the same images the
  preview showed. Every mounted hook instance computes the same pool for the
  active draft, so the last one written is the one on screen.
*/
let latestPreviewImagePool: PreviewImagePool = EMPTY_PREVIEW_IMAGE_POOL;

export function getLatestPreviewImagePool(): PreviewImagePool {
  return latestPreviewImagePool;
}

/*
  The image pool gallery previews fill from (see preview-image-fill): the
  draft's own images, the user's library, and the brand logo. The returned
  object keeps its identity until its CONTENTS change, so text edits and
  other document churn never rebuild a memoized preview document.
*/
export function usePreviewImagePool(): PreviewImagePool {
  const doc = useEditorStore((state) => state.doc);
  const sessionId = useEditorStore((state) => state.authorId);
  const libraryAssets = useQuery(
    api.assets.listForSession,
    sessionId === null ? "skip" : { sessionId },
  );
  const brandLogo = useConfirmedBrandLogo();
  const brandLogoUrl = brandLogo?.src ?? null;

  /*
    A string key first, then the pool rebuilt from it: the key only changes
    when the pool's contents do.
  */
  const poolKey = useMemo(
    () =>
      getPreviewImagePoolKey(
        buildPreviewImagePool({
          draftDoc: doc,
          libraryImages: libraryAssets ?? [],
          brandLogoUrl,
        }),
      ),
    [doc, libraryAssets, brandLogoUrl],
  );
  const pool = useMemo(() => parsePreviewImagePoolKey(poolKey), [poolKey]);
  useEffect(() => {
    latestPreviewImagePool = pool;
  }, [pool]);
  return pool;
}
