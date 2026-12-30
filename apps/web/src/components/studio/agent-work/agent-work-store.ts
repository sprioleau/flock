"use client";

import { useSyncExternalStore } from "react";
import type { Operation } from "@flock/email-sdk";

/*
  What the chat agent is working on right now, for the canvas: which draft
  (the dot tide in its header) and which blocks (the turning outline). The chat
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

let turnDocumentId: string | null = null;
let isTurnActive = false;
let target: { key: string; shownAtMs: number } | null = null;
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

/*
  A user turn began: it edits this draft until the next one begins, even if
  the user switches drafts meanwhile.
*/
export function beginAgentTurn(documentId: string | null): void {
  showTarget(null);
  turnDocumentId = documentId;
  emit();
}

export function setIsAgentTurnActive(nextIsActive: boolean): void {
  if (nextIsActive === isTurnActive) {
    return;
  }
  isTurnActive = nextIsActive;
  if (!nextIsActive) {
    showTarget(null);
  }
  emit();
}

/*
  The block the agent is writing a change to, or null when it is not on one.
*/
export function setAgentTargetBlock(blockId: string | null): void {
  if (turnDocumentId === null || !isTurnActive) {
    return;
  }
  const key = blockId === null ? null : toKey(turnDocumentId, blockId);
  if (key === (target?.key ?? null)) {
    cancelQueued();
    return;
  }
  const shownForMs = target === null ? Number.POSITIVE_INFINITY : Date.now() - target.shownAtMs;
  if (shownForMs >= MIN_TARGET_DWELL_MS) {
    showTarget(key);
    return;
  }
  cancelQueued();
  queuedTimer = setTimeout(() => showTarget(key), MIN_TARGET_DWELL_MS - shownForMs);
}

/*
  The blocks an operation changes or creates. Email-wide changes have none.
*/
export function getOperationBlockId(operation: Operation): string | null {
  if (operation.name === "addSection") {
    return operation.section.id;
  }
  if (operation.name === "addBlock") {
    return operation.block.id;
  }
  return "blockId" in operation && typeof operation.blockId === "string" ? operation.blockId : null;
}

/*
  The agent's changes were just applied to this turn's draft.
*/
export function landAgentOperations(operations: readonly Operation[]): void {
  if (turnDocumentId === null) {
    return;
  }
  const keys = new Set<string>();
  for (const operation of operations) {
    const blockId = getOperationBlockId(operation);
    if (blockId !== null) {
      keys.add(toKey(turnDocumentId, blockId));
    }
  }
  for (const key of keys) {
    setPhase(key, "landing");
  }
  showTarget(null);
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
