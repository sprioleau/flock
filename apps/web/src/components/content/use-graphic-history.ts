"use client";

import { useState } from "react";

/*
  Undo for one graphic. Changes that carry the same key and follow each
  other (a drag, a slider, typing) count as one step.
*/

const MAX_STEPS = 60;

interface History<Value> {
  past: Value[];
  present: Value;
  future: Value[];
  lastKey: string | null;
}

export function changeHistory<Value>(history: History<Value>, { next, key }: { next: Value; key: string | null }): History<Value> {
  const isSameGesture = key !== null && key === history.lastKey;
  return {
    past: isSameGesture ? history.past : [...history.past, history.present].slice(-MAX_STEPS),
    present: next,
    future: [],
    lastKey: key,
  };
}

export function undoHistory<Value>(history: History<Value>): History<Value> {
  const previous = history.past.at(-1);
  return previous === undefined
    ? history
    : { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future], lastKey: null };
}

export function redoHistory<Value>(history: History<Value>): History<Value> {
  const next = history.future[0];
  return next === undefined
    ? history
    : { past: [...history.past, history.present], present: next, future: history.future.slice(1), lastKey: null };
}

export function useGraphicHistory<Value>(initial: Value) {
  const [history, setHistory] = useState<History<Value>>({ past: [], present: initial, future: [], lastKey: null });
  return {
    value: history.present,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    change: (update: (value: Value) => Value, key: string | null = null) =>
      setHistory((current) => changeHistory(current, { next: update(current.present), key })),
    /*
      Ends a gesture, so the next change starts a new step.
    */
    settle: () => setHistory((current) => ({ ...current, lastKey: null })),
    undo: () => setHistory(undoHistory),
    redo: () => setHistory(redoHistory),
  };
}
