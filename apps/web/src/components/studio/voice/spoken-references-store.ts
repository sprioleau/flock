"use client";

import { create } from "zustand";
import type { TargetDescription } from "@/lib/voice-references/canvas-targets";
import type { ReferenceTarget, ResolvedReference } from "@/lib/voice-references/resolve-reference";
import type { ReferenceMatch } from "@/lib/voice-references/scan-references";
import type { SpokenReference } from "@/lib/voice-references/spoken-references-context";

/*
  The composer's spoken references, shared by the composer (pills), the
  canvas overlay (marching outlines) and the chat transport (what the agent
  is told). One dictation session at a time: it starts when the mic starts
  and ends when the message is sent or the draft is cleared.
*/

export function targetKey(target: ReferenceTarget): string {
  return `${target.documentId}/${target.blockId ?? ""}`;
}

/*
  How long outlines stay on the canvas after dictation stops.
*/
export const HIGHLIGHT_LINGER_MS = 3200;

interface SpokenReferencesState {
  /*
    Where dictated text starts in the composer; text typed before the mic
    started is never read for references. Null when no session is open.
  */
  fromIndex: number | null;
  isListening: boolean;
  matches: ReferenceMatch[];
  references: Record<string, ResolvedReference>;
  /*
    Canvas descriptions by target key, read when each reference resolved.
  */
  descriptions: Record<string, TargetDescription>;
  /*
    The pill under the pointer, whose target the canvas outlines.
  */
  hoveredKey: string | null;
  /*
    The ambiguous reference whose choices are open, numbered on the canvas.
  */
  choosingKey: string | null;
  highlightUntil: number;
  /*
    What the last sent message carried, read by the chat transport.
  */
  sentReferences: SpokenReference[];

  beginSession: (fromIndex: number) => void;
  setListening: (isListening: boolean) => void;
  setResolution: (input: {
    matches: ReferenceMatch[];
    references: Record<string, ResolvedReference>;
    descriptions: Record<string, TargetDescription>;
  }) => void;
  chooseCandidate: (input: { key: string; target: ReferenceTarget }) => void;
  setHoveredKey: (key: string | null) => void;
  setChoosingKey: (key: string | null) => void;
  setSentReferences: (references: SpokenReference[]) => void;
  endSession: () => void;
}

export const useSpokenReferencesStore = create<SpokenReferencesState>()((set) => ({
  fromIndex: null,
  isListening: false,
  matches: [],
  references: {},
  descriptions: {},
  hoveredKey: null,
  choosingKey: null,
  highlightUntil: 0,
  sentReferences: [],

  beginSession: (fromIndex) =>
    set({
      fromIndex,
      isListening: true,
      matches: [],
      references: {},
      hoveredKey: null,
      choosingKey: null,
      highlightUntil: Number.POSITIVE_INFINITY,
    }),
  setListening: (isListening) =>
    set({ isListening, highlightUntil: isListening ? Number.POSITIVE_INFINITY : Date.now() + HIGHLIGHT_LINGER_MS }),
  setResolution: ({ matches, references, descriptions }) =>
    set((state) => ({ matches, references, descriptions: { ...state.descriptions, ...descriptions } })),
  chooseCandidate: ({ key, target }) =>
    set((state) => {
      const reference = state.references[key];
      if (reference === undefined) {
        return {};
      }
      return {
        choosingKey: null,
        highlightUntil: Date.now() + HIGHLIGHT_LINGER_MS,
        references: {
          ...state.references,
          [key]: {
            ...reference,
            status: "resolved",
            target,
            reason: `You picked it from ${reference.candidates.length} matches`,
          },
        },
      };
    }),
  setHoveredKey: (hoveredKey) => set({ hoveredKey }),
  setChoosingKey: (choosingKey) => set({ choosingKey }),
  setSentReferences: (sentReferences) => set({ sentReferences }),
  endSession: () =>
    set({
      fromIndex: null,
      isListening: false,
      matches: [],
      references: {},
      hoveredKey: null,
      choosingKey: null,
      highlightUntil: 0,
    }),
}));

/*
  The settled references of the open session, in the shape the agent gets.
  Ambiguous, pending and unresolved ones are left out: the words stay in the
  message, and the agent can ask.
*/
export function collectSpokenReferences({
  text,
  fromIndex = 0,
}: {
  text: string;
  /*
    Only references spoken at or after this character. Voice mode sends a
    long hold as several commands, one per pause, each with its own words.
  */
  fromIndex?: number;
}): SpokenReference[] {
  const { matches, references, descriptions } = useSpokenReferencesStore.getState();
  const collected: SpokenReference[] = [];
  for (const match of matches) {
    if (match.start < fromIndex) {
      continue;
    }
    const reference = references[match.key];
    if (reference === undefined || reference.target === null) {
      continue;
    }
    if (reference.status !== "resolved" && reference.status !== "guess") {
      continue;
    }
    if (text.slice(match.start, match.end).toLowerCase() !== match.text.toLowerCase()) {
      continue;
    }
    const description = descriptions[targetKey(reference.target)];
    collected.push({
      phrase: match.text,
      documentId: reference.target.documentId,
      ...(reference.target.blockId === undefined ? {} : { blockId: reference.target.blockId }),
      level: reference.target.level,
      label: (description?.label ?? reference.target.level).slice(0, 40),
      title: (description?.title ?? "").slice(0, 160),
      draftName: (description?.draftName ?? "").slice(0, 160),
      ...(reference.status === "guess" ? { isGuess: true } : {}),
    });
  }
  return collected.slice(0, 20);
}
