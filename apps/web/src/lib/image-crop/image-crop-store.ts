"use client";

import type { BlockId } from "@flock/email-sdk";
import { create } from "zustand";
import type { CropRatioId, CropRect, ImageSize } from "./geometry";

/*
  The open crop session, if any. Ephemeral like the AI image preview store:
  nothing here reaches the document until Apply, which saves a cropped copy
  and commits it as one undoable edit. Keyed by document as well as block,
  because forked sibling drafts on one canvas share block ids.
*/

export interface CropSession {
  documentId: string | null;
  blockId: BlockId;
  originalSrc: string;
  image: ImageSize;
  rect: CropRect;
  ratioId: CropRatioId;
  isSaving: boolean;
}

export type CropStatus =
  | { kind: "loading"; documentId: string | null; blockId: BlockId; message: string }
  | { kind: "error"; documentId: string | null; blockId: BlockId; message: string };

interface ImageCropState {
  session: CropSession | null;
  /*
    Work outside a session (opening one, the Circle shape's square crop) or
    the last failure, shown in the image panel.
  */
  status: CropStatus | null;
  openSession: (session: Omit<CropSession, "isSaving">) => void;
  updateSession: (patch: Partial<Pick<CropSession, "rect" | "ratioId" | "isSaving">>) => void;
  closeSession: () => void;
  setStatus: (status: CropStatus | null) => void;
}

export const useImageCropStore = create<ImageCropState>((set) => ({
  session: null,
  status: null,
  openSession: (session) => set({ session: { ...session, isSaving: false }, status: null }),
  updateSession: (patch) =>
    set((state) => (state.session === null ? state : { session: { ...state.session, ...patch } })),
  closeSession: () => set({ session: null }),
  setStatus: (status) => set({ status }),
}));

export function getIsSessionFor(
  session: { documentId: string | null; blockId: BlockId } | null,
  target: { documentId: string | null; blockId: BlockId },
): boolean {
  return session !== null && session.blockId === target.blockId && session.documentId === target.documentId;
}
