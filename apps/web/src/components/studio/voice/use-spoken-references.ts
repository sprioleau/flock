"use client";

import { useCallback, useEffect, useRef } from "react";
import {
  describeTarget,
  hitTestCanvas,
  readCanvasSnapshot,
  warmImageColors,
  type TargetDescription,
} from "@/lib/voice-references/canvas-targets";
import { pruneTrail, type TrailSample } from "@/lib/voice-references/pointer-trail";
import { resolveAll, type ResolvedReference } from "@/lib/voice-references/resolve-reference";
import { scanReferences } from "@/lib/voice-references/scan-references";
import { targetKey, useSpokenReferencesStore } from "./spoken-references-store";

/*
  Binds the composer's dictation to the canvas. While the mic is on it
  samples what the pointer is over (pointer-trail.ts), and every time the
  transcript changes it finds the references in the new words and resolves
  them against that trail and the drafts in view.

  Once dictation stops no NEW references are bound (typed words are just
  words), but the ones already bound stay until the message is sent, and a
  "the blue one" that was still waiting for a scope is settled.
*/

const SAMPLE_INTERVAL_MS = 50;

export function useSpokenReferences({ text, isListening }: { text: string; isListening: boolean }): {
  beginSession: (fromIndex: number) => void;
  endSession: () => void;
} {
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const trailRef = useRef<TrailSample[]>([]);
  const fromIndex = useSpokenReferencesStore((state) => state.fromIndex);

  /*
    The pointer, wherever it is. Passive and cheap: it only stores the point.
  */
  useEffect(() => {
    const handlePointerMove = (event: PointerEvent): void => {
      pointerRef.current = { x: event.clientX, y: event.clientY };
    };
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    return () => window.removeEventListener("pointermove", handlePointerMove);
  }, []);

  useEffect(() => {
    useSpokenReferencesStore.getState().setListening(isListening);
    if (!isListening) {
      return;
    }
    const sample = (): void => {
      const now = performance.now();
      const point = pointerRef.current;
      trailRef.current = pruneTrail({
        samples: [...trailRef.current, { time: now, target: point === null ? null : hitTestCanvas(point) }],
        now,
      });
    };
    warmImageColors();
    sample();
    const interval = window.setInterval(sample, SAMPLE_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [isListening]);

  useEffect(() => {
    if (fromIndex === null) {
      return;
    }
    const store = useSpokenReferencesStore.getState();
    const previous = new Map<string, ResolvedReference>(Object.entries(store.references));
    const scanned = scanReferences({ text, fromIndex });
    const matches = isListening ? scanned : scanned.filter((match) => previous.has(match.key));
    const snapshot = readCanvasSnapshot();
    const resolved = resolveAll({
      text,
      matches,
      previous,
      trail: trailRef.current,
      now: performance.now(),
      isListening,
      snapshot,
    });
    const descriptions: Record<string, TargetDescription> = {};
    for (const reference of resolved.values()) {
      for (const target of [reference.target, ...reference.candidates]) {
        if (target === null) {
          continue;
        }
        const key = targetKey(target);
        if (store.descriptions[key] !== undefined || descriptions[key] !== undefined) {
          continue;
        }
        const description = describeTarget(target);
        if (description !== null) {
          descriptions[key] = description;
        }
      }
    }
    store.setResolution({ matches, references: Object.fromEntries(resolved), descriptions });
  }, [text, isListening, fromIndex]);

  const beginSession = useCallback((startIndex: number) => {
    trailRef.current = [];
    useSpokenReferencesStore.getState().beginSession(startIndex);
  }, []);
  const endSession = useCallback(() => {
    useSpokenReferencesStore.getState().endSession();
  }, []);

  return { beginSession, endSession };
}
