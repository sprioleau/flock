"use client";

import { useSyncExternalStore } from "react";
import type { EmailDocument } from "@flock/email-sdk";
import type { Id } from "@convex/_generated/dataModel";
import { toast } from "@/components/ui/toast";
import { MOCK_MODEL_HEADER } from "@/lib/chat-contract";
import { peekEditorStore } from "@/lib/editor-store";
import { recordPersonaRunStart } from "./persona-run-clock";
import { NOTHING_TO_REVIEW_MESSAGE, analyzeReviewableContent } from "./reviewable-content";

/*
  Manual persona sweep — "Check now" (owner ask, 2026-07-31): the human can
  walk into a document and ask the enabled agents for a fresh review of the
  CURRENT state, without waiting for a settled edit or a cooldown window.

  Semantics:
  - Bypasses the client-side settled-edit trigger entirely (this module
    calls /api/personas directly) and sends `isManualSweep: true`, which
    tells the route to skip its cooldown + outline-unchanged backstops.
  - LEGITIMATE WHILE PAUSED: pause stops the ambient watcher's spend; an
    explicit click is the user choosing to spend one call. The pause flag is
    not touched.
  - Single-flight across every "Check now" button (module-level flag exposed
    via useIsPersonaSweepInFlight) — one batched Gemini call at most; the
    route's per-document in-flight guard is the server backstop.
  - Stamps the run clock for the swept personas, ON SUCCESS ONLY, so the
    facepile popover's "checks again" countdown reflects the manual run. A
    failed sweep stamps nothing: the route records the failure and the
    agent's card offers Try again (retryPersonaCheck below).

  Findings land in Convex exactly like an ambient run's (the route persists
  them; reactive queries deliver them to every tab), and the status
  choreography (reading → thinking → idle, cursor presentation) plays as
  normal because the route writes the same presence statuses.
*/

let isSweepInFlight = false;

const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/*
  Reactive: is a manual sweep currently running? (Disables the buttons.)
*/
export function useIsPersonaSweepInFlight(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => isSweepInFlight,
    () => false,
  );
}

interface SweepResult {
  isOk: boolean;
  /*
    Server-side skip (e.g. another run already in flight).
  */
  skippedReason?: string;
  /*
    How many suggestions the check produced (completed runs only).
  */
  findingCount?: number;
}

/*
  The result line a completed check with nothing to suggest shows, so a
  person who pressed Check now can tell it ran: the agent by name when
  there was one, otherwise how many agents looked.
*/
export function formatAllClearMessage(personaNames: readonly string[]): string {
  if (personaNames.length === 1) {
    return `All clear: no suggestions from ${personaNames[0]}`;
  }
  return `All clear: no suggestions from ${personaNames.length} agents`;
}

export const SWEEP_ALREADY_RUNNING_MESSAGE = "Your agents are already checking this email";

/*
  Fresh-tokens note the model sees for a manual sweep.
*/
const MANUAL_SWEEP_TRIGGER_SUMMARY =
  "The user explicitly asked for a fresh review of the email as it is right now.";

/*
  Run one manual sweep for the given personas (all enabled ones for the
  sweep-all button; a single slug for a persona popover's button).
*/
export async function requestPersonaSweep({
  documentId,
  personaSlugs,
  isMockRun = false,
  announcedNames,
}: {
  documentId: string;
  personaSlugs: readonly string[];
  /*
    The swept agents' names, from a button a person pressed: a completed
    check with no suggestions then says so ("All clear: ..."), and a check
    the route skipped because one is already running says that. Left out
    by scripted callers (the /demo sequencer), which narrate for themselves.
  */
  announcedNames?: readonly string[];
  /*
    Ask the route for its deterministic mock findings instead of a model call —
    the chat route's `x-flock-mock: 1` convention, and everything downstream of
    the call (dry-run, persistence, presence choreography, staleness) stays
    real. The scripted /demo run is the caller that wants this: a public route
    cannot spend a shared free-tier quota per visitor.

    Note where the authority sits, and it is NOT here. A client header can only
    ever ask for LESS spend, so it is safe for a caller to set — but it is not
    a guard, because an abuser can simply not send it. The guard is the
    document row: `/api/personas` reads `documents.isDemo` off the row it
    already fetches and forces the mock from it, whatever this argument said
    (lib/demo/mock-authority.ts). Callers keep this flag as a redundant
    statement of intent, never as the protection.
  */
  isMockRun?: boolean;
}): Promise<SweepResult> {
  if (isSweepInFlight || personaSlugs.length === 0) {
    return { isOk: false };
  }
  /*
    NOTHING TO REVIEW YET (reviewable-content.ts): an email of placeholders
    and sample copy gets a friendly no-op instead of a run. Checked here on
    the draft's live store so the answer is instant, and again by the route
    (the authority) for a draft this tab has no store for.
  */
  const liveDoc = readLiveDocument(documentId);
  if (liveDoc !== null && !analyzeReviewableContent(liveDoc).hasRealContent) {
    toast.info(NOTHING_TO_REVIEW_MESSAGE);
    return { isOk: true, skippedReason: "no-real-content" };
  }
  isSweepInFlight = true;
  notifyListeners();
  try {
    const nowMs = Date.now();
    const response = await fetch("/api/personas", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(isMockRun ? { [MOCK_MODEL_HEADER]: "1" } : {}),
      },
      body: JSON.stringify({
        documentId,
        personaSlugs: [...personaSlugs],
        triggerSummary: MANUAL_SWEEP_TRIGGER_SUMMARY,
        isManualSweep: true,
      }),
    });
    const payload = (await response.json()) as
      | { isOk: true; skippedReason?: string; findings?: unknown[] }
      | { isOk: false; message: string };
    if (!payload.isOk) {
      console.warn("[personas] manual sweep failed:", payload.message);
      return { isOk: false };
    }
    if (payload.skippedReason === "no-real-content") {
      toast.info(NOTHING_TO_REVIEW_MESSAGE);
    }
    if (payload.skippedReason !== undefined) {
      if (announcedNames !== undefined && payload.skippedReason === "run-in-flight") {
        toast.info(SWEEP_ALREADY_RUNNING_MESSAGE);
      }
      return { isOk: true, skippedReason: payload.skippedReason };
    }
    for (const slug of personaSlugs) {
      recordPersonaRunStart({ documentId, slug, atMs: nowMs });
    }
    const findingCount = payload.findings?.length ?? 0;
    if (announcedNames !== undefined && findingCount === 0) {
      toast.success(formatAllClearMessage(announcedNames));
    }
    return { isOk: true, findingCount };
  } catch (error) {
    console.warn("[personas] manual sweep failed:", error);
    return { isOk: false };
  } finally {
    isSweepInFlight = false;
    notifyListeners();
  }
}

/*
  The draft's document as this tab has it, when its editor store is live.
*/
function readLiveDocument(documentId: string): EmailDocument | null {
  const state = peekEditorStore(documentId as Id<"documents">)?.getState();
  if (state === undefined || !state.isDocumentReady || state.documentId !== documentId) {
    return null;
  }
  return state.doc as EmailDocument;
}

/*
  "Try again" on a failed check: re-run that one agent now. The same request
  as its "Check now" button (a manual sweep), named for what the person
  pressed. A success clears the failure note in every tab; another failure
  replaces it with the new reason.
*/
export function retryPersonaCheck({
  documentId,
  personaSlug,
}: {
  documentId: string;
  personaSlug: string;
}): Promise<SweepResult> {
  return requestPersonaSweep({ documentId, personaSlugs: [personaSlug] });
}
