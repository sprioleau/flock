"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowRightIcon, SparklesIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  buildSuggestionPins,
  stackPinTops,
  useSuggestionInboxStore,
  type InboxSuggestion,
  type SuggestionPin,
} from "@/lib/suggestions/suggestion-inbox-store";
import { openAgentsPanel } from "../agents/agents-panel-store";
import { usePersonaAvatars } from "../personas/AgentAvatar";
import { SuggestionInboxCard } from "./SuggestionInboxCard";

/*
  On-screen pin size and the gap kept between stacked pins.
*/
const PIN_SIZE_PX = 24;
const PIN_GAP_PX = 6;

/*
  The pins column: a full-height rail in the gutter on the email's LEFT
  edge, outside the frame, so a pin never covers content. Each pending
  suggestion pins beside the top of the block it is about, in its agent's
  color, with a count when several agents point at the same block. Pins
  stack downward when blocks sit too close for two.

  Active frame only: forked drafts share block ids, and the suggestions
  belong to the active document.
*/
export function SuggestionPinRail({ documentId }: { documentId: string }) {
  const items = useSuggestionInboxStore((state) => state.items);
  const storeDocumentId = useSuggestionInboxStore((state) => state.documentId);
  const railRef = useRef<HTMLDivElement | null>(null);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const [placedPins, setPlacedPins] = useState<{ pin: SuggestionPin; top: number }[]>([]);
  const isForThisFrame = storeDocumentId === documentId;

  /*
    Re-place pins when the email reflows (edits, viewport toggle, images
    loading): the content box resizes with its content.
  */
  useEffect(() => {
    const content = railRef.current?.parentElement ?? null;
    if (content === null) {
      return;
    }
    const observer = new ResizeObserver(() => setLayoutVersion((version) => version + 1));
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const rail = railRef.current;
    if (rail === null) {
      return;
    }
    setPlacedPins(isForThisFrame ? placePins({ rail, items }) : []);
  }, [items, isForThisFrame, layoutVersion]);

  return (
    <div
      ref={railRef}
      className="pointer-events-none absolute inset-y-0 right-full z-10 w-0"
      style={{ marginRight: "calc(22px / var(--canvas-zoom, 1))" }}
      data-testid="suggestion-pin-rail"
    >
      {placedPins.map(({ pin, top }) => (
        <SuggestionPinButton key={pin.blockId} pin={pin} top={top} />
      ))}
    </div>
  );
}

/*
  Measure where each pin goes, in the rail's own pixels.
*/
function placePins({
  rail,
  items,
}: {
  rail: HTMLElement;
  items: InboxSuggestion[];
}): { pin: SuggestionPin; top: number }[] {
  const canvasRoot = rail.parentElement?.querySelector<HTMLElement>("[data-canvas-document-id]");
  if (canvasRoot === null || canvasRoot === undefined || items.length === 0) {
    return [];
  }
  const railRect = rail.getBoundingClientRect();
  /*
    The rail lives inside the zoomed frame: screen deltas are divided by
    the measured scale to become the rail's own pixels.
  */
  const scale = rail.offsetHeight > 0 ? railRect.height / rail.offsetHeight : 1;
  const findBlock = (blockId: string) =>
    canvasRoot.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockId)}"]`);
  const pins = buildSuggestionPins({
    items,
    hasBlock: (blockId) => {
      const element = findBlock(blockId);
      return element !== null && element.getBoundingClientRect().height > 0;
    },
  });
  const tops = pins.map(
    (pin) => (findBlock(pin.blockId)!.getBoundingClientRect().top - railRect.top) / scale,
  );
  const stacked = stackPinTops({ tops, minGap: (PIN_SIZE_PX + PIN_GAP_PX) / scale });
  return pins.map((pin, index) => ({ pin, top: stacked[index]! }));
}

function SuggestionPinButton({ pin, top }: { pin: SuggestionPin; top: number }) {
  const [isOpen, setIsOpen] = useState(false);
  const avatars = usePersonaAvatars(pin.items.map((item) => item.personaSlug));
  const count = pin.items.length;
  const firstItem = pin.items[0]!;
  const label =
    count === 1
      ? `Suggestion from ${firstItem.personaName}: ${firstItem.title}`
      : `${count} suggestions on this block`;

  return (
    <div className="absolute right-0 size-0" style={{ top }}>
      {/*
        Screen-size pin hanging left of the rail's edge: the scale undoes the
        canvas zoom around the pin's top-right corner.
      */}
      <div
        className="absolute top-0 right-0"
        style={{
          transform: "scale(calc(1 / var(--canvas-zoom, 1)))",
          transformOrigin: "top right",
        }}
      >
        <Popover open={isOpen} onOpenChange={setIsOpen}>
          <PopoverTrigger
            aria-label={label}
            className={
              "pointer-events-auto flex cursor-pointer items-center justify-center gap-0.5 rounded-full " +
              "text-xs font-semibold text-white shadow-md ring-2 ring-background transition-transform " +
              "hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            }
            style={{
              backgroundColor: pin.color,
              height: PIN_SIZE_PX,
              minWidth: PIN_SIZE_PX,
              paddingInline: count > 1 ? 6 : 0,
            }}
            data-testid="suggestion-pin"
            data-suggestion-pin-block-id={pin.blockId}
          >
            <SparklesIcon className="size-3.5" aria-hidden />
            {count > 1 && <span>{count}</span>}
          </PopoverTrigger>
          <PopoverContent
            side="left"
            align="start"
            positionerClassName="z-40"
            className="flex w-72 flex-col gap-3 p-3"
            data-testid="suggestion-pin-popover"
          >
            {pin.items.map((item) => (
              <SuggestionInboxCard
                key={item.id}
                item={item}
                avatar={avatars.get(item.personaSlug)}
                isAgentShown
                onAfterAction={() => setIsOpen(false)}
              />
            ))}
            {/*
              Every pending suggestion, not just this block's: the Agents
              panel, unfiltered.
            */}
            <div className="border-t pt-2">
              <button
                type="button"
                className={
                  "inline-flex cursor-pointer items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground " +
                  "hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                }
                onClick={() => {
                  setIsOpen(false);
                  openAgentsPanel({ tab: "suggestions" });
                }}
                data-testid="suggestion-pin-see-all"
              >
                See all suggestions
                <ArrowRightIcon className="size-3" aria-hidden />
              </button>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}
