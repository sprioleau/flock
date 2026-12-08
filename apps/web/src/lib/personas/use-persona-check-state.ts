"use client";

import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

/*
  Where an agent's check stands, for any surface that shows an agent (the
  facepile hover card, its avatar badge, the recommendations dialog):

  - "running": a check is in flight (presence status reading or thinking).
    Show a spinner and "Checking now".
  - "failed": the agent's LAST check on this email failed
    (convex/personaRuns.ts). Show "Couldn't finish this check", the plain
    reason in `failure.message`, and a Try again button that calls
    retryPersonaCheck({ documentId, personaSlug }) from persona-sweep.ts.
  - "idle": nothing to report; the usual next-check line applies.

  Running wins over failed: pressing Try again flips the card straight to
  "Checking now", and the failure clears in every tab when the retry lands.
*/

export type PersonaRunFailureRow = FunctionReturnType<
  typeof api.personaRuns.listPersonaRunFailures
>[number];

export type PersonaCheckPhase = "running" | "failed" | "idle";

export interface PersonaCheckState {
  phase: PersonaCheckPhase;
  failure: PersonaRunFailureRow | null;
}

export function selectPersonaCheckState({
  personaStatus,
  failure,
}: {
  personaStatus: "idle" | "reading" | "thinking" | undefined;
  failure: PersonaRunFailureRow | null;
}): PersonaCheckState {
  if (personaStatus === "reading" || personaStatus === "thinking") {
    return { phase: "running", failure };
  }
  if (failure !== null) {
    return { phase: "failed", failure };
  }
  return { phase: "idle", failure: null };
}

/*
  Every failed agent on one email, keyed by slug. One subscription per
  surface; pass the map down rather than subscribing per avatar.
*/
export function usePersonaRunFailures(
  documentId: Id<"documents"> | null,
): ReadonlyMap<string, PersonaRunFailureRow> {
  const rows = useQuery(
    api.personaRuns.listPersonaRunFailures,
    documentId !== null ? { documentId } : "skip",
  );
  return new Map((rows ?? []).map((row) => [row.personaSlug, row]));
}

export function usePersonaCheckState({
  documentId,
  slug,
  personaStatus,
}: {
  documentId: Id<"documents"> | null;
  slug: string;
  personaStatus: "idle" | "reading" | "thinking" | undefined;
}): PersonaCheckState {
  const failures = usePersonaRunFailures(documentId);
  return selectPersonaCheckState({ personaStatus, failure: failures.get(slug) ?? null });
}
