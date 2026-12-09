"use client";

import { useEffect, useRef, useState } from "react";
import { InboxIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { decideHandoffMode, getAgentsReadyToFly } from "@/lib/suggestions/agent-handoff";
import {
  getDisplayedInboxCount,
  groupSuggestionsByAgent,
  useSuggestionInboxStore,
} from "@/lib/suggestions/suggestion-inbox-store";
import { useUiSurfaceAttentionRequest } from "@/lib/ui-surfaces";
import { CountBadge } from "../CountBadge";
import { AgentAvatar, usePersonaAvatars } from "../personas/AgentAvatar";
import { findAgentCursorElement, readVisibleCursorTip } from "../presence/agent-cursor-dom";
import { SuggestionInboxCard } from "./SuggestionInboxCard";

/*
  The ONE place every pending agent suggestion is listed (owner decision
  "C: Pins plus inbox"). The badge counts what has landed; a new suggestion
  lands when its hand-off finishes: the agent's own cursor flies from its
  work spot to this button, the button wiggles, the count ticks up and the
  cursor flies back. With reduced motion, or when the trip could not be
  seen, the count simply updates.
*/
export function SuggestionInboxButton() {
  const items = useSuggestionInboxStore((state) => state.items);
  const arrivals = useSuggestionInboxStore((state) => state.arrivals);
  const announcement = useSuggestionInboxStore((state) => state.announcement);
  const displayedCount = getDisplayedInboxCount({ items, arrivals });
  const [isOpen, setIsOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const avatars = usePersonaAvatars(items.map((item) => item.personaSlug));

  /*
    The demo's "Show the agents' cards" lands here now.
  */
  useUiSurfaceAttentionRequest("suggestions", () => setIsOpen(true));

  useHandoffCoordinator(buttonRef);
  useDepositWiggle(buttonRef);

  const groups = groupSuggestionsByAgent(items);
  const label =
    displayedCount === 0
      ? "Suggestions inbox, empty"
      : `Suggestions inbox, ${displayedCount} pending`;

  return (
    <>
      <Popover open={isOpen} onOpenChange={setIsOpen}>
        <PopoverTrigger
          render={
            <Button
              ref={buttonRef}
              variant="ghost"
              size="icon-sm"
              aria-label={label}
              /*
                Solid 2px focus ring (the shared Button's is a soft 3px halo).
              */
              className="relative focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="suggestion-inbox-button"
            />
          }
        >
          <InboxIcon />
          <CountBadge
            count={displayedCount}
            className="-top-1 -right-1"
            data-testid="suggestion-inbox-badge"
          />
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="flex max-h-[min(32rem,70vh)] w-80 flex-col gap-0 overflow-y-auto p-0"
          data-testid="suggestion-inbox-popover"
        >
          <div className="border-b px-3 py-2 text-xs font-medium text-muted-foreground">
            Suggestions{items.length > 0 ? ` · ${items.length}` : ""}
          </div>
          {groups.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              No suggestions right now. Your agents will leave them here.
            </p>
          ) : (
            groups.map((group) => (
              <section
                key={group.personaSlug}
                aria-label={`${group.personaName} suggestions`}
                className="flex flex-col gap-3 border-b px-3 py-3 last:border-b-0"
              >
                <h3 className="inline-flex items-center gap-1.5 text-xs font-medium">
                  <AgentAvatar
                    name={group.personaName}
                    color={group.personaColor}
                    avatar={avatars.get(group.personaSlug)}
                    size="xs"
                  />
                  {group.personaName}
                </h3>
                {group.items.map((item) => (
                  <SuggestionInboxCard
                    key={item.id}
                    item={item}
                    avatar={avatars.get(item.personaSlug)}
                    isAgentShown={false}
                    onAfterAction={() => setIsOpen(false)}
                  />
                ))}
              </section>
            ))
          )}
        </PopoverContent>
      </Popover>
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
  Lives here because the inbox button is where every trip ends.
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
