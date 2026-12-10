"use client";

import { useEffect, useRef } from "react";
import { BotIcon, BotOffIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useAgentsPanelStore } from "@/lib/agents/agents-panel-store";
import { useArePersonasPaused } from "@/lib/personas/enabled-personas";
import { decideHandoffMode, getAgentsReadyToFly } from "@/lib/suggestions/agent-handoff";
import {
  getDisplayedInboxCount,
  useSuggestionInboxStore,
} from "@/lib/suggestions/suggestion-inbox-store";
import { useUiSurfaceAttentionRequest, useUiSurfaceOpenRequest } from "@/lib/ui-surfaces";
import { cn } from "@/lib/utils";
import { CountBadge } from "../CountBadge";
import { findAgentCursorElement, readVisibleCursorTip } from "../presence/agent-cursor-dom";

/*
  The ONE toolbar entry to the agents: opens and closes the Agents side
  panel (AgentsPanel). It replaced the Agents menu and the separate
  suggestions inbox button, so its badge is the count of suggestions
  waiting to be reviewed.

  It is still where every suggestion hand-off ends: an agent's own cursor
  flies from its work spot to this button, the button wiggles, the count
  ticks up and the cursor flies back. With reduced motion, or when the trip
  could not be seen, the count simply updates.

  Agent-parity: openPanel("agents") opens the Team tab and
  openPanel("recommendations") the History tab. The /demo's "Show the
  agents' cards" (attention on "suggestions") opens To review and moves
  focus into it.
*/
export function AgentsPanelButton() {
  const items = useSuggestionInboxStore((state) => state.items);
  const arrivals = useSuggestionInboxStore((state) => state.arrivals);
  const announcement = useSuggestionInboxStore((state) => state.announcement);
  const displayedCount = getDisplayedInboxCount({ items, arrivals });
  const isOpen = useAgentsPanelStore((state) => state.isOpen);
  const arePersonasPaused = useArePersonasPaused();
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useUiSurfaceOpenRequest("agents", () =>
    useAgentsPanelStore.getState().openAgentsPanel({ tab: "team" }),
  );
  useUiSurfaceOpenRequest("recommendations", () =>
    useAgentsPanelStore.getState().openAgentsPanel({ tab: "history", personaSlug: null }),
  );
  useUiSurfaceAttentionRequest("suggestions", () => {
    useAgentsPanelStore.getState().openAgentsPanel({ tab: "review", personaSlug: null });
    /*
      Attention means focus too (ui-surfaces.ts): land on the open tab once
      the panel is no longer inert.
    */
    window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>('[data-testid="agents-panel-tab-review"]')
        ?.focus();
    });
  });

  useHandoffCoordinator(buttonRef);
  useDepositWiggle(buttonRef);

  const pendingLabel =
    displayedCount === 0
      ? "no suggestions to review"
      : displayedCount === 1
        ? "1 suggestion to review"
        : `${displayedCount} suggestions to review`;
  const label = `Agents${arePersonasPaused ? " (paused)" : ""}, ${pendingLabel}`;

  return (
    <>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                ref={buttonRef}
                variant="ghost"
                size="icon-sm"
                aria-label={label}
                aria-pressed={isOpen}
                onClick={() => useAgentsPanelStore.getState().toggleAgentsPanel()}
                /*
                  Solid 2px focus ring (the shared Button's is a soft 3px halo).
                */
                className={cn(
                  "relative focus-visible:ring-2 focus-visible:ring-ring",
                  isOpen && "bg-muted",
                  arePersonasPaused && "text-muted-foreground",
                )}
                data-testid="agents-panel-button"
                data-paused={arePersonasPaused || undefined}
              />
            }
          >
            {arePersonasPaused ? <BotOffIcon /> : <BotIcon />}
            <CountBadge
              count={displayedCount}
              className="-top-1 -right-1"
              data-testid="suggestion-inbox-badge"
            />
          </TooltipTrigger>
          <TooltipContent side="bottom">{label}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      {/*
        Polite: a new suggestion is news, never an interruption.
      */}
      <span className="sr-only" aria-live="polite" data-testid="suggestion-inbox-announcement">
        {announcement}
      </span>
    </>
  );
}

/*
  A flight that has not come home by now is called off (its cursor never
  took off, or was torn down without saying so): what it carried lands.
*/
const FLIGHT_WATCHDOG_MS = 4_000;

function getPrefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/*
  Decides each hand-off. An agent with suggestions to hand in either flies
  (its own presence cursor makes the trip, see useAgentHandoffFlight) or,
  when that trip could not be watched, lands them straight on the badge.
  Lives here because this button is where every trip ends.
*/
function useHandoffCoordinator(targetRef: React.RefObject<HTMLButtonElement | null>): void {
  const arrivals = useSuggestionInboxStore((state) => state.arrivals);
  const flights = useSuggestionInboxStore((state) => state.flights);
  const watchdogsRef = useRef(new Map<string, number>());

  useEffect(() => {
    const store = useSuggestionInboxStore.getState();
    const readySlugs = getAgentsReadyToFly({
      arrivals,
      flyingSlugs: flights.map((flight) => flight.personaSlug),
    });
    for (const personaSlug of readySlugs) {
      const button = targetRef.current;
      const inboxRect = button?.getBoundingClientRect() ?? null;
      const cursorElement = findAgentCursorElement(personaSlug);
      const mode = decideHandoffMode({
        isReducedMotion: getPrefersReducedMotion(),
        cursorTip: cursorElement !== null ? readVisibleCursorTip(cursorElement) : null,
        inboxRect,
        viewport: { width: window.innerWidth, height: window.innerHeight },
      });
      if (mode === "land" || inboxRect === null) {
        store.landAgentArrivals(personaSlug);
        continue;
      }
      store.startFlight({
        personaSlug,
        target: {
          x: (inboxRect.left + inboxRect.right) / 2,
          y: (inboxRect.top + inboxRect.bottom) / 2,
        },
      });
      const watchdogs = watchdogsRef.current;
      window.clearTimeout(watchdogs.get(personaSlug));
      watchdogs.set(
        personaSlug,
        window.setTimeout(() => {
          watchdogs.delete(personaSlug);
          const current = useSuggestionInboxStore.getState();
          if (current.flights.some((flight) => flight.personaSlug === personaSlug)) {
            current.landAgentArrivals(personaSlug);
            current.finishFlight(personaSlug);
          }
        }, FLIGHT_WATCHDOG_MS),
      );
    }
  }, [arrivals, flights, targetRef]);

  useEffect(() => {
    const watchdogs = watchdogsRef.current;
    return () => {
      for (const timerId of watchdogs.values()) {
        window.clearTimeout(timerId);
      }
      watchdogs.clear();
    };
  }, []);
}

/*
  The button wiggles each time a flying cursor drops suggestions off.
*/
function useDepositWiggle(targetRef: React.RefObject<HTMLButtonElement | null>): void {
  const depositCount = useSuggestionInboxStore((state) => state.depositCount);
  const lastDepositCountRef = useRef(depositCount);

  useEffect(() => {
    const target = targetRef.current;
    const hasNewDeposit = depositCount > lastDepositCountRef.current;
    lastDepositCountRef.current = depositCount;
    if (!hasNewDeposit || target === null || getPrefersReducedMotion()) {
      return;
    }
    target.animate(
      [
        { transform: "rotate(0deg)" },
        { transform: "rotate(-14deg)" },
        { transform: "rotate(11deg)" },
        { transform: "rotate(-7deg)" },
        { transform: "rotate(4deg)" },
        { transform: "rotate(0deg)" },
      ],
      { duration: 480, easing: "ease-out" },
    );
  }, [depositCount, targetRef]);
}
