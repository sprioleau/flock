"use client";

import type { BlockId } from "@flock/email-sdk";
import { create } from "zustand";

/*
  Ephemeral per-block AI image state: the run in flight, and the images a
  run made, which exist ONLY here until the person applies one.

  HARD INVARIANT: this store is the only place data URIs / base64 image data
  may live. Nothing here is persisted, undoable, or sent to Convex, and the
  document never sees it: the canvas paints the selected choice over the
  block (ImageBlockCanvasSlot), while the block's committed src stays put.
  Apply uploads one image and commits its https URL as one op; Discard
  drops the run and nothing was ever stored.
*/

export interface GeneratedImageChoice {
  base64: string;
  mimeType: string;
  alt: string;
  /*
    `data:<mimeType>;base64,<base64>` — what the preview paints.
  */
  dataUri: string;
}

/*
  Which panel tool started the run: the image panel opens that tool's field
  while its run is in flight or its results wait. Left out means Generate.
*/
export type ImageRunTool = "generate" | "remove-background" | "animate";

export type ImagePreview = { tool?: ImageRunTool } & (
  | { status: "generating"; prompt: string; count: number }
  | { status: "applying"; prompt: string }
  | { status: "error"; prompt: string; message: string }
);

export interface GeneratedImageResults {
  prompt: string;
  images: GeneratedImageChoice[];
  /*
    The choice painted on the canvas right now.
  */
  selectedIndex: number;
  /*
    Images of the run that didn't finish.
  */
  failedCount: number;
  tool?: ImageRunTool;
}

interface ImagePreviewState {
  previewsByBlockId: Partial<Record<BlockId, ImagePreview>>;
  resultsByBlockId: Partial<Record<BlockId, GeneratedImageResults>>;
  beginGenerating: (blockId: BlockId, run: { prompt: string; count: number; tool?: ImageRunTool }) => void;
  beginApplying: (blockId: BlockId) => void;
  markError: (blockId: BlockId, message: string) => void;
  clearPreview: (blockId: BlockId) => void;
  setResults: (blockId: BlockId, results: GeneratedImageResults) => void;
  selectResult: (blockId: BlockId, index: number) => void;
  clearResults: (blockId: BlockId) => void;
}

function without<T>(record: Partial<Record<BlockId, T>>, blockId: BlockId): Partial<Record<BlockId, T>> {
  const next = { ...record };
  delete next[blockId];
  return next;
}

function withTool(tool: ImageRunTool | undefined): { tool?: ImageRunTool } {
  return tool === undefined ? {} : { tool };
}

/*
  The tool whose run (in flight, failed or waiting to be applied) a block
  has, or null when it has none.
*/
export function getActiveImageRunTool(
  state: Pick<ImagePreviewState, "previewsByBlockId" | "resultsByBlockId">,
  blockId: BlockId,
): ImageRunTool | null {
  const preview = state.previewsByBlockId[blockId];
  const results = state.resultsByBlockId[blockId];
  if (preview === undefined && results === undefined) {
    return null;
  }
  return preview?.tool ?? results?.tool ?? "generate";
}

export const useImagePreviewStore = create<ImagePreviewState>()((set) => ({
  previewsByBlockId: {},
  resultsByBlockId: {},
  beginGenerating: (blockId, { prompt, count, tool }) =>
    set((state) => ({
      previewsByBlockId: {
        ...state.previewsByBlockId,
        [blockId]: { status: "generating", prompt, count, ...(tool === undefined ? {} : { tool }) },
      },
    })),
  beginApplying: (blockId) =>
    set((state) => ({
      previewsByBlockId: {
        ...state.previewsByBlockId,
        [blockId]: {
          status: "applying",
          prompt: state.resultsByBlockId[blockId]?.prompt ?? "",
          ...withTool(state.resultsByBlockId[blockId]?.tool),
        },
      },
    })),
  markError: (blockId, message) =>
    set((state) => ({
      previewsByBlockId: {
        ...state.previewsByBlockId,
        [blockId]: {
          status: "error",
          prompt: state.previewsByBlockId[blockId]?.prompt ?? "",
          message,
          ...withTool(state.previewsByBlockId[blockId]?.tool ?? state.resultsByBlockId[blockId]?.tool),
        },
      },
    })),
  clearPreview: (blockId) => set((state) => ({ previewsByBlockId: without(state.previewsByBlockId, blockId) })),
  setResults: (blockId, results) =>
    set((state) => ({ resultsByBlockId: { ...state.resultsByBlockId, [blockId]: results } })),
  selectResult: (blockId, index) =>
    set((state) => {
      const results = state.resultsByBlockId[blockId];
      if (results === undefined || index < 0 || index >= results.images.length) {
        return {};
      }
      return { resultsByBlockId: { ...state.resultsByBlockId, [blockId]: { ...results, selectedIndex: index } } };
    }),
  clearResults: (blockId) => set((state) => ({ resultsByBlockId: without(state.resultsByBlockId, blockId) })),
}));
