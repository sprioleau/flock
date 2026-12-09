"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { InboxIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  getDisplayedInboxCount,
  groupSuggestionsByAgent,
  useSuggestionInboxStore,
  type InboxArrival,
} from "@/lib/suggestions/suggestion-inbox-store";
import { useUiSurfaceAttentionRequest } from "@/lib/ui-surfaces";
import { CountBadge } from "../CountBadge";
import { AgentAvatar, usePersonaAvatars } from "../personas/AgentAvatar";
import { AgentPointer } from "../presence/AgentPointer";
import { SuggestionInboxCard } from "./SuggestionInboxCard";

/*
  The ONE place every pending agent suggestion is listed (owner decision
  "C: Pins plus inbox"). The badge counts what has landed; a new suggestion
  lands when its hand-off finishes: the agent's cursor flies from the block
  to this button, the button wiggles and the count ticks up. With reduced
  motion the count simply updates.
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

  const groups = groupSuggestionsByAgent(items);
  const flyingArrival = arrivals[0] ?? null;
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
      {flyingArrival !== null && (
        <SuggestionHandoff
          key={flyingArrival.suggestionId}
          arrival={flyingArrival}
          targetRef={buttonRef}
        />
      )}
    </>
  );
}

const HANDOFF_DURATION_MS = 900;

/*
  Where the agent is right now: its live cursor's tip in the active frame,
  else just right of the pin it placed (so the pointer leaves the pin
  rather than covering it), else the block's top-left corner.
*/
function findHandoffStart(arrival: InboxArrival): { x: number; y: number } | null {
  const frame = document.querySelector('[data-testid="draft-frame"][data-active="true"]') ?? document;
  const cursor = frame.querySelector<HTMLElement>(
    `[data-testid="persona-cursor"][data-persona-slug="${CSS.escape(arrival.personaSlug)}"]`,
  );
  if (cursor !== null && cursor.getBoundingClientRect().width > 0) {
    const rect = cursor.getBoundingClientRect();
    return { x: rect.left, y: rect.top };
  }
  for (const blockId of arrival.targetBlockIds) {
    const pin = frame.querySelector<HTMLElement>(
      `[data-suggestion-pin-block-id="${CSS.escape(blockId)}"]`,
    );
    if (pin !== null) {
      const rect = pin.getBoundingClientRect();
      return { x: rect.right + 2, y: rect.top + rect.height / 2 };
    }
    const block = frame.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockId)}"]`);
    if (block !== null) {
      const rect = block.getBoundingClientRect();
      return { x: rect.left, y: rect.top };
    }
  }
  return null;
}

const ARC_BOW_PX = 80;
const VIEWPORT_MARGIN_PX = 24;

/*
  The arc's midpoint: halfway along the straight line, pushed sideways
  (perpendicular to it, toward the bottom of the screen) and clamped
  inside the viewport.
*/
function getArcMidpoint({
  fromX,
  fromY,
  toX,
  toY,
}: {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}): { midX: number; midY: number } {
  const deltaX = toX - fromX;
  const deltaY = toY - fromY;
  const length = Math.hypot(deltaX, deltaY) || 1;
  const sign = deltaX >= 0 ? 1 : -1;
  const midX = (fromX + toX) / 2 + (-deltaY / length) * ARC_BOW_PX * sign;
  const midY = (fromY + toY) / 2 + (deltaX / length) * ARC_BOW_PX * sign;
  return {
    midX: Math.min(Math.max(midX, VIEWPORT_MARGIN_PX), window.innerWidth - VIEWPORT_MARGIN_PX),
    midY: Math.min(Math.max(midY, VIEWPORT_MARGIN_PX), window.innerHeight - VIEWPORT_MARGIN_PX),
  };
}

function getPrefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/*
  One hand-off: a copy of the agent's pointer travels to the inbox, then the
  button wiggles and the arrival is marked landed (which ticks the badge).
  The motion is imperative (Web Animations) so no clock lives in React.
*/
function SuggestionHandoff({
  arrival,
  targetRef,
}: {
  arrival: InboxArrival;
  targetRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const pointerRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const { completeArrival } = useSuggestionInboxStore.getState();
    const target = targetRef.current;
    const pointer = pointerRef.current;
    const start = findHandoffStart(arrival);
    if (target === null || pointer === null || start === null || getPrefersReducedMotion()) {
      completeArrival(arrival.suggestionId);
      return;
    }
    const end = target.getBoundingClientRect();
    const fromX = start.x;
    const fromY = start.y;
    const toX = end.left + end.width / 2;
    const toY = end.top + end.height / 2;
    /*
      A gentle arc that bows out to the side of the straight line, kept
      inside the viewport (the inbox sits at the very top, so bowing
      upward would leave the screen). The pointer stays solid for most of
      the trip and only shrinks into the button at the end.
    */
    const { midX, midY } = getArcMidpoint({ fromX, fromY, toX, toY });
    const flight = pointer.animate(
      [
        { transform: `translate(${fromX}px, ${fromY}px) scale(1)`, opacity: 1 },
        { transform: `translate(${midX}px, ${midY}px) scale(1)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${toX}px, ${toY}px) scale(0.9)`, opacity: 1, offset: 0.85 },
        { transform: `translate(${toX}px, ${toY}px) scale(0.4)`, opacity: 0 },
      ],
      { duration: HANDOFF_DURATION_MS, easing: "cubic-bezier(0.45, 0, 0.2, 1)", fill: "forwards" },
    );
    let isCancelled = false;
    flight.onfinish = () => {
      if (isCancelled) {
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
      completeArrival(arrival.suggestionId);
    };
    /*
      If the suggestion leaves mid-flight the store drops the arrival and
      this unmounts: cancel the motion.
    */
    return () => {
      isCancelled = true;
      flight.cancel();
    };
  }, [arrival, targetRef]);

  return createPortal(
    <div
      ref={pointerRef}
      aria-hidden
      className="pointer-events-none fixed top-0 left-0 z-[100] size-[34px]"
      style={{ transform: "translate(-200px, -200px)" }}
      data-testid="suggestion-handoff-pointer"
    >
      <div className="relative">
        <AgentPointer color={arrival.personaColor} />
      </div>
    </div>,
    document.body,
  );
}
