"use client";

import { LoaderCircleIcon, TriangleAlertIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { retryPersonaCheck, useIsPersonaSweepInFlight } from "@/lib/personas/persona-sweep";
import type { PersonaCheckState } from "@/lib/personas/use-persona-check-state";
import { cn } from "@/lib/utils";

/*
  The running and failed rows for one agent's check (canvas-content-21,
  chat-r4). A failed check used to look exactly like a clean pass; now:

  - running: a spinner and "Checking now".
  - failed:  "Couldn't finish this check", the plain reason, and Try again,
             which re-runs this agent's check right away.
  - idle:    renders nothing, so callers can drop it in above their usual
             next-check line.

  Red is kept to the icon; the words stay in the normal text colours.
  Feed it usePersonaCheckState (lib/personas/use-persona-check-state.ts).
*/
export function PersonaCheckStatus({
  documentId,
  slug,
  name,
  state,
  className,
}: {
  documentId: string | null;
  slug: string;
  /*
    The agent's name, for the Try again button's accessible label.
  */
  name: string;
  state: PersonaCheckState;
  className?: string;
}) {
  const isSweepInFlight = useIsPersonaSweepInFlight();

  if (state.phase === "running") {
    return (
      <p
        className={cn("flex items-center gap-1.5 text-xs text-muted-foreground", className)}
        role="status"
      >
        <LoaderCircleIcon className="size-3.5 animate-spin" aria-hidden />
        Checking now
      </p>
    );
  }

  if (state.phase === "failed" && state.failure !== null) {
    return (
      <div
        className={cn("flex items-start gap-2 rounded-md border px-2.5 py-2", className)}
        role="alert"
      >
        <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-foreground">Couldn&apos;t finish this check</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{state.failure.message}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="shrink-0"
          disabled={isSweepInFlight || documentId === null}
          aria-label={`Try ${name}'s check again`}
          onClick={() => {
            if (documentId !== null) {
              void retryPersonaCheck({ documentId, personaSlug: slug });
            }
          }}
        >
          Try again
        </Button>
      </div>
    );
  }

  return null;
}

/*
  The same state as a small badge for an agent's avatar (the facepile):
  a spinning ring while checking, an alert dot after a failed check, and
  nothing otherwise. Position it absolutely over the avatar's corner.
*/
export function PersonaCheckBadge({
  state,
  className,
}: {
  state: PersonaCheckState;
  className?: string;
}) {
  if (state.phase === "running") {
    return (
      <span
        className={cn(
          "flex size-3 items-center justify-center rounded-full bg-background",
          className,
        )}
        aria-label="Checking now"
        role="img"
      >
        <LoaderCircleIcon className="size-2.5 animate-spin text-muted-foreground" aria-hidden />
      </span>
    );
  }
  if (state.phase === "failed") {
    return (
      <span
        className={cn(
          "flex size-3 items-center justify-center rounded-full bg-destructive ring-2 ring-background",
          className,
        )}
        aria-label="Couldn't finish its last check"
        role="img"
      />
    );
  }
  return null;
}
