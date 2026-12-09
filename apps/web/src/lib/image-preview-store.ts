"use client";

import type { BlockId } from "@flock/email-sdk";
import { create } from "zustand";

/*
  Ephemeral per-block AI image state: what the canvas overlays while a
  generation runs, and the images a run made so the panel can offer them.

  Nothing here is persisted, undoable, or sent to Convex. Every image in
  `resultsByBlockId` is already stored and registered in the library; only
  the one the person picks becomes the block's src, through one
  updateBlockProperties op.
*/

export interface GeneratedImageChoice {
  src: string;
  alt: string;
}

export type ImagePreview =
  | { status: "generating"; prompt: string; count: number }
  | { status: "error"; prompt: string; message: string };

export interface GeneratedImageResults {
  prompt: string;
  images: GeneratedImageChoice[];
  /*
    Images of the run that didn't finish.
  */
  failedCount: number;
}

interface ImagePreviewState {
  previewsByBlockId: Partial<Record<BlockId, ImagePreview>>;
  resultsByBlockId: Partial<Record<BlockId, GeneratedImageResults>>;
  beginGenerating: (blockId: BlockId, run: { prompt: string; count: number }) => void;
  markError: (blockId: BlockId, message: string) => void;
  clearPreview: (blockId: BlockId) => void;
  setResults: (blockId: BlockId, results: GeneratedImageResults) => void;
}

export const useImagePreviewStore = create<ImagePreviewState>()((set) => ({
  previewsByBlockId: {},
  resultsByBlockId: {},
  beginGenerating: (blockId, { prompt, count }) =>
    set((state) => ({
      previewsByBlockId: {
        ...state.previewsByBlockId,
        [blockId]: { status: "generating", prompt, count },
      },
    })),
  markError: (blockId, message) =>
    set((state) => ({
      previewsByBlockId: {
        ...state.previewsByBlockId,
        [blockId]: { status: "error", prompt: state.previewsByBlockId[blockId]?.prompt ?? "", message },
      },
    })),
  clearPreview: (blockId) =>
    set((state) => {
      const nextPreviewsByBlockId = { ...state.previewsByBlockId };
      delete nextPreviewsByBlockId[blockId];
      return { previewsByBlockId: nextPreviewsByBlockId };
    }),
  setResults: (blockId, results) =>
    set((state) => ({
      resultsByBlockId: { ...state.resultsByBlockId, [blockId]: results },
    })),
}));
