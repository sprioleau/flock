"use client";

import { useEffect, useRef } from "react";
import { BotIcon, BotOffIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useArePersonasPaused } from "@/lib/personas/enabled-personas";
import { decideHandoffMode, getAgentsReadyToFly } from "@/lib/suggestions/agent-handoff";
import {
  getDisplayedInboxCount,
  useSuggestionInboxStore,
} from "@/lib/suggestions/suggestion-inbox-store";
import { cn } from "@/lib/utils";
import { CountBadge } from "../CountBadge";
import { findAgentCursorElement, readVisibleCursorTip } from "../presence/agent-cursor-dom";
import { useAgentsPanelStore } from "./agents-panel-store";

/*
  The ONE toolbar entry point for the agents (owner decision, Agents side
  panel): it replaces the old agent menu and the suggestions inbox popover.
  A click opens the Agents panel on Suggestions; clicking again closes it.

  The button is also where every hand-off ends: a new suggestion lands when
  the agent's own cursor flies from its work spot to this button, the
  button wiggles, the count ticks up and the cursor flies back. With
  reduced motion, or when the trip could not be seen, the count simply
  updates. That is why it never folds into the More menu.

  When agents are paused the bot is slashed and dimmed; the panel header
  offers Resume.
*/
export function AgentsButton({ isLabelShown = true }: { isLabelShown?: boolean }) {
  const items = useSuggestionInboxStore((state) => state.items);
  const arrivals = useSuggestionInboxStore((state) => state.arrivals);
  const announcement = useSuggestionInboxStore((state) => state.announcement);
  const waitingCount = useSuggestionInboxStore((state) => state.waitingSlugs.length);
  /*
    Landed suggestions plus the ones the card cap is holding back, so the
    badge and the panel's Suggestions count always agree.
  */
  const displayedCount = getDisplayedInboxCount({ items, arrivals }) + waitingCount;
  const arePersonasPaused = useArePersonasPaused();
  const isPanelOpen = useAgentsPanelStore((state) => state.isOpen);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useHandoffCoordinator(buttonRef);
  useDepositWiggle(buttonRef);

  const label = getAgentsButtonLabel({ pendingCount: displayedCount, isPaused: arePersonasPaused });

  return (
    <>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                ref={buttonRef}
                variant="ghost"
                size={isLabelShown ? "sm" : "icon-sm"}
                aria-label={label}
                aria-expanded={isPanelOpen}
                /*
                  Solid 2px focus ring (the shared Button's is a soft 3px halo).
                */
                className={cn(
                  "relative focus-visible:ring-2 focus-visible:ring-ring",
                  isLabelShown && "gap-1.5 px-2",
                  arePersonasPaused && "text-muted-foreground",
                  isPanelOpen && "bg-accent text-accent-foreground",
                )}
                onClick={() => {
                  const panel = useAgentsPanelStore.getState();
                  if (panel.isOpen) {
                    panel.closeAgentsPanel();
                  } else {
                    panel.openAgentsPanel({ tab: "suggestions" });
                  }
                }}
                data-testid="suggestion-inbox-button"
                data-paused={arePersonasPaused || undefined}
              />
            }
          >
            {arePersonasPaused ? <BotOffIcon /> : <BotIcon />}
            {isLabelShown && <span>Agents</span>}
            <CountBadge
              count={displayedCount}
              className="-top-1 -right-1"
              data-testid="suggestion-inbox-badge"
            />
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {arePersonasPaused ? "Agents (paused)" : "Agents and their suggestions"}
          </TooltipContent>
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
  The button's accessible name: what it is, then what is waiting.
*/
export function getAgentsButtonLabel({
  pendingCount,
  isPaused,
}: {
  pendingCount: number;
  isPaused: boolean;
}): string {
  const name = isPaused ? "Agents (paused)" : "Agents";
  return pendingCount === 0 ? `${name}, nothing pending` : `${name}, ${pendingCount} pending`;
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
  Lives here because the Agents button is where every trip ends.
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
