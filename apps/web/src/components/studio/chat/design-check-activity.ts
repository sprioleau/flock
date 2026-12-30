import { useSyncExternalStore } from "react";

/*
  Which tool calls are waiting on the visual design check right now.

  The check runs INSIDE a client-result tool call (rebuildEmail, createDraft):
  the build has landed, but the call has not reported yet because its result
  is waiting for the review. To the chip that is still "input-available", so
  without this it would keep saying "Redesigning your email" over an email
  that is already redesigned. ToolPartChip reads this to say "Checking the
  design" instead.

  A tiny external store rather than React state: the controller that runs the
  check is not a component, and the chip is far from it.
*/

const runningToolCallIds = new Set<string>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function setDesignCheckRunning(toolCallId: string, isRunning: boolean): void {
  const wasRunning = runningToolCallIds.has(toolCallId);
  if (wasRunning === isRunning) return;
  if (isRunning) runningToolCallIds.add(toolCallId);
  else runningToolCallIds.delete(toolCallId);
  emit();
}

export function getIsDesignCheckRunning(toolCallId: string): boolean {
  return runningToolCallIds.has(toolCallId);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useIsDesignCheckRunning(toolCallId: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => runningToolCallIds.has(toolCallId),
    () => false,
  );
}

export function useIsAnyDesignCheckRunning(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => runningToolCallIds.size > 0,
    () => false,
  );
}
