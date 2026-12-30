"use client";

import { useSyncExternalStore } from "react";
import type { Operation } from "@flock/email-sdk";
import { getOperationStep, type AgentAction, type AgentStep } from "./agent-step";

/*
  What the chat agent is working on right now, for the canvas: which draft
  (the dot tide in its header), which blocks (the turning outline) and where
  its cursor is and what it says (AgentWorkCursor). The chat
  controller and ChatPanel write it; the draft header and the block shells
  read it. A module store like chat/agent-status.ts, because the writers are
  not components and the readers are far from them.

  A block goes through:
  - "working": the agent is writing a change to it (its tool call is streaming),
  - "leaving": the agent moved on, or the turn stopped, with nothing applied yet,
  - "landing": its change was just applied,
  - "settled": draws nothing. The server announces the same edit through
    presence for a couple of seconds, and this keeps that echo quiet in the
    tab that already showed it.
*/

export type AgentBlockPhase = "working" | "leaving" | "landing" | "settled";

/*
  The agent's cursor stays on the canvas for the whole turn once it has
  touched a block, like a person's would:
  - "working": on the block it is changing,
  - "done": its change was just applied, said in the past tense,
  - "thinking": parked where it was, between changes.
*/
export interface AgentCursor {
  documentId: string;
  /*
    Null keeps the cursor where it is.
  */
  blockId: string | null;
  action: AgentAction;
  state: "working" | "done" | "thinking";
  /*
    How many blocks the applied change covered ("done" only).
  */
  blockCount: number;
}

/*
  Long enough to register a block before moving to the next one, when a fast
  model names several blocks in a second.
*/
export const MIN_TARGET_DWELL_MS = 450;
export const LEAVE_MS = 300;
export const LAND_MS = 900;
/*
  Outlasts the server's own indicator (AGENT_EDIT_INDICATOR_MS, 2s) plus the
  round trip.
*/
export const SETTLED_MS = 4_000;
/*
  Long enough to read what the agent just did.
*/
export const CURSOR_DONE_MS = 1_800;

let turnDocumentId: string | null = null;
let isTurnActive = false;
let target: { key: string; shownAtMs: number } | null = null;
let cursor: AgentCursor | null = null;
let cursorDoneTimer: ReturnType<typeof setTimeout> | null = null;
let queuedTimer: ReturnType<typeof setTimeout> | null = null;

const phases = new Map<string, AgentBlockPhase>();
const phaseTimers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function toKey(documentId: string, blockId: string): string {
  return `${documentId}/${blockId}`;
}

function setPhase(key: string, phase: AgentBlockPhase | null): void {
  clearTimeout(phaseTimers.get(key));
  phaseTimers.delete(key);
  if (phase === null) {
    phases.delete(key);
  } else {
    phases.set(key, phase);
  }
  if (phase === "leaving") {
    phaseTimers.set(key, setTimeout(() => setPhase(key, null), LEAVE_MS));
  } else if (phase === "landing") {
    phaseTimers.set(key, setTimeout(() => setPhase(key, "settled"), LAND_MS));
  } else if (phase === "settled") {
    phaseTimers.set(key, setTimeout(() => setPhase(key, null), SETTLED_MS));
  }
  emit();
}

function cancelQueued(): void {
  if (queuedTimer !== null) {
    clearTimeout(queuedTimer);
    queuedTimer = null;
  }
}

function showTarget(key: string | null): void {
  cancelQueued();
  const previous = target;
  target = key === null ? null : { key, shownAtMs: Date.now() };
  if (previous !== null && phases.get(previous.key) === "working") {
    setPhase(previous.key, "leaving");
  }
  if (key !== null) {
    setPhase(key, "working");
  }
}

function setCursor(next: AgentCursor | null): void {
  if (cursorDoneTimer !== null) {
    clearTimeout(cursorDoneTimer);
    cursorDoneTimer = null;
  }
  cursor = next;
  if (next?.state === "done") {
    cursorDoneTimer = setTimeout(() => {
      cursorDoneTimer = null;
      settleCursor();
    }, CURSOR_DONE_MS);
  }
  emit();
}

/*
  Nothing to say about a block any more: wait on the canvas while the turn
  goes on, leave it once the turn is over.
*/
function settleCursor(): void {
  setCursor(cursor !== null && isTurnActive ? { ...cursor, state: "thinking" } : null);
}

/*
  A user turn began: it edits this draft until the next one begins, even if
  the user switches drafts meanwhile.
*/
export function beginAgentTurn(documentId: string | null): void {
  showTarget(null);
  turnDocumentId = documentId;
  setCursor(null);
}

export function setIsAgentTurnActive(nextIsActive: boolean): void {
  if (nextIsActive === isTurnActive) {
    return;
  }
  isTurnActive = nextIsActive;
  if (!nextIsActive) {
    showTarget(null);
    if (cursor?.state !== "done") {
      setCursor(null);
    }
  }
  emit();
}

function setWorkingCursor(documentId: string, step: AgentStep): void {
  const blockId = step.blockId ?? step.nearBlockId ?? null;
  /*
    With nowhere to go yet, it speaks from where it is, if it is anywhere.
  */
  if (blockId !== null || cursor !== null) {
    setCursor({ documentId, blockId, action: step.action, state: "working", blockCount: 1 });
  }
}

function showStep(step: AgentStep | null): void {
  const documentId = turnDocumentId;
  showTarget(step?.blockId == null || documentId === null ? null : toKey(documentId, step.blockId));
  if (step !== null && documentId !== null) {
    setWorkingCursor(documentId, step);
  } else if (cursor?.state === "working") {
    settleCursor();
  }
}

function isCursorOn(step: AgentStep): boolean {
  const blockId = step.blockId ?? step.nearBlockId ?? null;
  return blockId === null || cursor?.blockId === blockId;
}

/*
  The change the agent is writing, or null when it is not writing one.
*/
export function setAgentStep(step: AgentStep | null): void {
  if (turnDocumentId === null || !isTurnActive) {
    return;
  }
  const blockId = step?.blockId ?? null;
  const key = blockId === null ? null : toKey(turnDocumentId, blockId);
  if (key === (target?.key ?? null)) {
    cancelQueued();
    /*
      Same block, better words: the line being written says more now.
    */
    const isCursorCurrent =
      step === null ? cursor?.state !== "working" : cursor?.state === "working" && cursor.action === step.action && isCursorOn(step);
    if (!isCursorCurrent) {
      if (step === null) {
        settleCursor();
      } else {
        setWorkingCursor(turnDocumentId, step);
      }
    }
    return;
  }
  const shownForMs = target === null ? Number.POSITIVE_INFINITY : Date.now() - target.shownAtMs;
  if (shownForMs >= MIN_TARGET_DWELL_MS) {
    showStep(step);
    return;
  }
  cancelQueued();
  queuedTimer = setTimeout(() => showStep(step), MIN_TARGET_DWELL_MS - shownForMs);
}

/*
  The agent's changes were just applied to this turn's draft.
*/
export function landAgentOperations(operations: readonly Operation[]): void {
  if (turnDocumentId === null) {
    return;
  }
  const documentId = turnDocumentId;
  const stepsByBlockId = new Map<string, AgentStep & { blockId: string }>();
  for (const operation of operations) {
    const step = getOperationStep(operation);
    if (step !== null) {
      stepsByBlockId.set(step.blockId, step);
    }
  }
  for (const blockId of stepsByBlockId.keys()) {
    setPhase(toKey(documentId, blockId), "landing");
  }
  showTarget(null);
  const lastStep = [...stepsByBlockId.values()].at(-1);
  if (lastStep !== undefined) {
    const { blockId, action } = lastStep;
    setCursor({ documentId, blockId, action, state: "done", blockCount: stepsByBlockId.size });
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAgentBlockPhase(documentId: string | null, blockId: string): AgentBlockPhase | null {
  return documentId === null ? null : (phases.get(toKey(documentId, blockId)) ?? null);
}

export function getIsAgentWorkingOnDraft(documentId: string): boolean {
  return isTurnActive && turnDocumentId === documentId;
}

export function useAgentBlockPhase(documentId: string | null, blockId: string): AgentBlockPhase | null {
  return useSyncExternalStore(
    subscribe,
    () => getAgentBlockPhase(documentId, blockId),
    () => null,
  );
}

export function useIsAgentWorkingOnDraft(documentId: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => getIsAgentWorkingOnDraft(documentId),
    () => false,
  );
}

export function getAgentCursor(documentId: string | null): AgentCursor | null {
  return cursor !== null && cursor.documentId === documentId ? cursor : null;
}

export function useAgentCursor(documentId: string | null): AgentCursor | null {
  return useSyncExternalStore(
    subscribe,
    () => getAgentCursor(documentId),
    () => null,
  );
}
