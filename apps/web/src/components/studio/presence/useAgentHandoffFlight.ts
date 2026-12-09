"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { getArcMidpoint, type ScreenPoint } from "@/lib/suggestions/agent-handoff";
import {
  useSuggestionInboxStore,
  type AgentFlight,
} from "@/lib/suggestions/suggestion-inbox-store";
import { isInActiveFrame, readRestingCursorTip, readVisibleCursorTip } from "./agent-cursor-dom";

/*
  The suggestion hand-off, played by the agent's own presence cursor.

  The cursor lives inside the canvas overlay, which clips at the email's
  scrollport, so for the trip its body (pointer and label) is drawn in a
  fixed layer on top of the page instead, starting exactly where it was.
  It is never in both places: the overlay stops drawing it in the same
  render. The cursor swoops to the inbox, deposits what it carries (the
  badge counts up and the button wiggles), swoops back to its work spot
  (wherever that is by then) and is drawn in the overlay again.
*/

const OUTBOUND_MS = 700;
const DEPOSIT_DWELL_MS = 260;
const INBOUND_MS = 700;
const FLIGHT_EASING = "cubic-bezier(0.45, 0, 0.2, 1)";
/*
  The label rides along but fades for the trip: near the toolbar it would
  run off the right edge of the screen.
*/
const LABEL_FADE_MS = 180;

export interface AgentHandoffLaunch {
  /*
    The flight this launch plays; a launch outlives its flight by one
    render at most, and is ignored once the flight is over.
  */
  flight: AgentFlight;
  start: ScreenPoint;
  target: ScreenPoint;
}

function translate(point: ScreenPoint): string {
  return `translate(${point.x}px, ${point.y}px)`;
}

function getViewport() {
  return { width: window.innerWidth, height: window.innerHeight };
}

export function useAgentHandoffFlight({
  slug,
  cursorRef,
}: {
  slug: string;
  cursorRef: RefObject<HTMLDivElement | null>;
}): { launch: AgentHandoffLaunch | null; flightRef: RefObject<HTMLDivElement | null> } {
  const flight = useSuggestionInboxStore(
    (state) => state.flights.find((candidate) => candidate.personaSlug === slug) ?? null,
  );
  const [claimedLaunch, setClaimedLaunch] = useState<AgentHandoffLaunch | null>(null);
  /*
    Over (or called off) the moment its flight leaves the store.
  */
  const launch = claimedLaunch !== null && claimedLaunch.flight === flight ? claimedLaunch : null;
  const flightRef = useRef<HTMLDivElement | null>(null);

  /*
    Take off from wherever the cursor is drawn right now.
  */
  useLayoutEffect(() => {
    const cursorElement = cursorRef.current;
    if (
      flight === null ||
      launch !== null ||
      cursorElement === null ||
      !isInActiveFrame(cursorElement)
    ) {
      return;
    }
    const start = readVisibleCursorTip(cursorElement);
    if (start === null) {
      /*
        Gone from view since the inbox decided to fly: land without one.
      */
      const store = useSuggestionInboxStore.getState();
      store.landAgentArrivals(slug);
      store.finishFlight(slug);
      return;
    }
    setClaimedLaunch({ flight, start, target: flight.target });
  }, [flight, launch, slug, cursorRef]);

  useLayoutEffect(() => {
    const maybeFlightElement = flightRef.current;
    if (launch === null || maybeFlightElement === null) {
      return;
    }
    const flightElement: HTMLDivElement = maybeFlightElement;
    const store = useSuggestionInboxStore.getState;
    const label = flightElement.querySelector<HTMLElement>(".flock-persona-cursor__pill");
    const { start, target } = launch;
    const animations: Animation[] = [];
    let dwellTimerId: number | null = null;
    let isDone = false;

    const outboundMid = getArcMidpoint({ from: start, to: target, viewport: getViewport() });
    const outbound = flightElement.animate(
      [
        { transform: translate(start) },
        { transform: translate(outboundMid), offset: 0.5 },
        { transform: translate(target) },
      ],
      { duration: OUTBOUND_MS, easing: FLIGHT_EASING, fill: "forwards" },
    );
    animations.push(outbound);
    if (label !== null) {
      animations.push(
        label.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: LABEL_FADE_MS,
          fill: "forwards",
        }),
      );
    }

    function flyHome(): void {
      const cursorElement = cursorRef.current;
      const resting = cursorElement !== null ? readRestingCursorTip(cursorElement) : null;
      const home = resting?.tip ?? start;
      /*
        If the work spot is out of sight by now (scrolled away, or the
        agent stopped presenting) the cursor fades on its way back rather
        than flying somewhere it cannot be seen.
      */
      const isHomeShown = resting?.isShown ?? false;
      const inboundMid = getArcMidpoint({ from: target, to: home, viewport: getViewport() });
      const inbound = flightElement.animate(
        [
          { transform: translate(target), opacity: 1 },
          { transform: translate(inboundMid), opacity: 1, offset: 0.5 },
          { transform: translate(home), opacity: isHomeShown ? 1 : 0 },
        ],
        { duration: INBOUND_MS, easing: FLIGHT_EASING, fill: "forwards" },
      );
      animations.push(inbound);
      if (label !== null && isHomeShown) {
        animations.push(
          label.animate([{ opacity: 0 }, { opacity: 1 }], {
            delay: INBOUND_MS - LABEL_FADE_MS,
            duration: LABEL_FADE_MS,
            fill: "forwards",
          }),
        );
      }
      inbound.onfinish = () => {
        isDone = true;
        store().finishFlight(slug);
      };
    }

    outbound.onfinish = () => {
      store().depositFlight(slug);
      dwellTimerId = window.setTimeout(flyHome, DEPOSIT_DWELL_MS);
    };

    return () => {
      if (dwellTimerId !== null) {
        window.clearTimeout(dwellTimerId);
      }
      for (const animation of animations) {
        animation.cancel();
      }
      if (!isDone) {
        /*
          Cut short (the cursor left the canvas, or the inbox reset): what
          it carried still lands, and the agent is home.
        */
        store().landAgentArrivals(slug);
        store().finishFlight(slug);
      }
    };
  }, [launch, slug, cursorRef]);

  return { launch, flightRef };
}
