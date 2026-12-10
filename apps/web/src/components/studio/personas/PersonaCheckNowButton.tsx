"use client";

import { Loader2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requestPersonaSweep, useIsPersonaSweepInFlight } from "@/lib/personas/persona-sweep";

/*
  "Check now" — the human's explicit trigger for a persona review of the
  document AS IS (persona-sweep.ts owns the semantics: bypasses cooldowns
  and the settled-edit trigger, works while paused, single batched call).
  One shared button for every placement: the facepile hover card (that one
  agent), the Agents panel header and its empty state (the filtered agent,
  or every enabled one).

  FEEDBACK. While the check runs the button spins and reads "Checking…";
  when it finishes with nothing to suggest a toast says so ("All clear: no
  suggestions from 3 agents"), because an empty list alone looks exactly
  like a check that never ran. Suggestions announce themselves (cards,
  pins and the inbox hand-off); a failure shows on the agent's card.
*/
export function PersonaCheckNowButton({
  documentId,
  personaSlugs,
  personaNames,
}: {
  documentId: string | null;
  personaSlugs: readonly string[];
  /*
    The agents' names, in personaSlugs order, for the result toast. Slugs
    stand in when left out.
  */
  personaNames?: readonly string[];
}) {
  const isSweepInFlight = useIsPersonaSweepInFlight();
  const isDisabled = isSweepInFlight || documentId === null || personaSlugs.length === 0;
  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      className="shrink-0"
      disabled={isDisabled}
      aria-busy={isSweepInFlight}
      onClick={() => {
        if (documentId !== null) {
          void requestPersonaSweep({
            documentId,
            personaSlugs,
            announcedNames: personaNames ?? personaSlugs,
          });
        }
      }}
      data-testid="persona-check-now"
      data-state={isSweepInFlight ? "checking" : "idle"}
    >
      {isSweepInFlight && <Loader2Icon className="size-3 animate-spin" aria-hidden />}
      {isSweepInFlight ? "Checking…" : "Check now"}
    </Button>
  );
}
