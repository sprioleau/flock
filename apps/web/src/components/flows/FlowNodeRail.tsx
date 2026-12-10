"use client";

import {
  ArrowRightFromLineIcon,
  BrainCircuitIcon,
  GripVerticalIcon,
  LayersIcon,
  LayoutGridIcon,
  SlidersHorizontalIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { FLOW_NODE_SPECS, type FlowNodeKind } from "@flock/flows";
import { cn } from "@/lib/utils";
import { NODE_ICONS, PORT_COLOR_VARIABLE } from "./FlowNodeCard";

/*
  The add rail: one icon per kind of node, in the order a flow reads.
  Hovering (or clicking) a category opens its list beside the rail. Each
  row adds its node on click, or drags onto the canvas to place it; a grip
  on the right end of the row shows on hover as the hint that it drags.
*/

export const RAIL_DRAG_TYPE = "application/x-flock-flow-node-kind";

type RailCategory = {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  kinds: FlowNodeKind[];
};

export const RAIL_CATEGORIES: RailCategory[] = [
  {
    id: "content",
    label: "Content",
    hint: "Copy, images and your brand to start from",
    icon: LayersIcon,
    kinds: ["text", "image", "brand"],
  },
  {
    id: "generate",
    label: "Generate",
    hint: "Steps that call a model",
    icon: BrainCircuitIcon,
    kinds: ["prompt", "generate"],
  },
  {
    id: "transform",
    label: "Transform",
    hint: "Free edits to an image",
    icon: SlidersHorizontalIcon,
    kinds: ["resize", "compose"],
  },
  {
    id: "output",
    label: "Output",
    hint: "Results you can use in your emails",
    icon: ArrowRightFromLineIcon,
    kinds: ["output"],
  },
  {
    id: "organize",
    label: "Organize",
    hint: "Tidy wiring, notes and frames",
    icon: LayoutGridIcon,
    kinds: ["router", "note", "group"],
  },
];

/*
  What each node is, short enough for one line in the list. The node's
  full description lives in its spec and shows in the properties panel.
*/
const RAIL_BLURBS: Record<FlowNodeKind, string> = {
  text: "Copy you type in",
  image: "A picture from a link or your library",
  brand: "Your logo, colors and voice",
  prompt: "Writes copy with a model",
  generate: "Makes an image with a model",
  resize: "Crops to an email size",
  compose: "Adds your logo and a line of text",
  output: "A named result for your emails",
  router: "Tidies wiring, passes things through",
  note: "A sticky note on the canvas",
  group: "A box that moves what's inside",
};

/*
  How long the list stays open after the pointer leaves, so moving from
  the rail into the list doesn't close it on the way.
*/
const CLOSE_DELAY_MS = 150;

function kindColor(kind: FlowNodeKind): string {
  return kind === "note" || kind === "group" || kind === "output"
    ? "var(--muted-foreground)"
    : PORT_COLOR_VARIABLE[FLOW_NODE_SPECS[kind].outputs[0]?.type ?? "text"];
}

export function FlowNodeRail({
  isLocked,
  onAdd,
}: {
  isLocked: boolean;
  onAdd: (kind: FlowNodeKind) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [openTop, setOpenTop] = useState(0);
  const closeTimerRef = useRef<number | null>(null);
  const railRef = useRef<HTMLElement | null>(null);

  function cancelClose() {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }

  function scheduleClose() {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => setOpenId(null), CLOSE_DELAY_MS);
  }

  function open(id: string, button: HTMLElement) {
    cancelClose();
    const railTop = railRef.current?.getBoundingClientRect().top ?? 0;
    setOpenTop(button.getBoundingClientRect().top - railTop);
    setOpenId(id);
  }

  useEffect(() => {
    if (openId === null) {
      return;
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpenId(null);
      }
    }
    function onPointerDown(event: PointerEvent) {
      if (railRef.current !== null && !railRef.current.contains(event.target as Node)) {
        setOpenId(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [openId]);

  useEffect(() => cancelClose, []);

  const category = RAIL_CATEGORIES.find((candidate) => candidate.id === openId) ?? null;

  function startDrag(event: DragEvent<HTMLButtonElement>, kind: FlowNodeKind) {
    event.dataTransfer.setData(RAIL_DRAG_TYPE, kind);
    event.dataTransfer.effectAllowed = "copy";
    /*
      Close once the drag has its snapshot of the row, so the list is out
      of the way of the drop.
    */
    window.setTimeout(() => setOpenId(null), 0);
  }

  return (
    <nav
      ref={railRef}
      aria-label="Add nodes"
      className="absolute top-1/2 left-3 -translate-y-1/2"
      onPointerLeave={scheduleClose}
      onPointerEnter={cancelClose}
    >
      <div className="flex flex-col gap-1 rounded-xl border bg-card p-1.5 shadow-sm">
        {RAIL_CATEGORIES.map((candidate) => {
          const Icon = candidate.icon;
          const isOpen = candidate.id === openId;
          return (
            <button
              key={candidate.id}
              type="button"
              aria-label={candidate.label}
              aria-expanded={isOpen}
              aria-controls="flow-node-rail-list"
              data-testid={`flow-rail-category-${candidate.id}`}
              className={cn(
                "flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                isOpen && "bg-accent text-foreground",
              )}
              onPointerEnter={(event) => open(candidate.id, event.currentTarget)}
              onFocus={(event) => open(candidate.id, event.currentTarget)}
              onClick={(event) => (isOpen ? setOpenId(null) : open(candidate.id, event.currentTarget))}
            >
              <Icon className="size-4" />
            </button>
          );
        })}
      </div>

      {category !== null && (
        /*
          The bridge on the left keeps the pointer inside the rail while it
          crosses the gap to the list.
        */
        <div className="absolute left-full pl-2" style={{ top: openTop - 6 }}>
          <div
            id="flow-node-rail-list"
            role="menu"
            aria-label={`${category.label} nodes`}
            className="w-64 rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-md"
            data-testid="flow-rail-list"
          >
            <div className="px-2 pt-1 pb-1.5">
              <p className="text-2xs font-semibold tracking-wide text-muted-foreground uppercase">{category.label}</p>
              <p className="text-2xs text-muted-foreground">{category.hint}</p>
            </div>
            {category.kinds.map((kind) => {
              const Icon = NODE_ICONS[kind];
              const spec = FLOW_NODE_SPECS[kind];
              return (
                <button
                  key={kind}
                  type="button"
                  role="menuitem"
                  draggable={!isLocked}
                  disabled={isLocked}
                  aria-label={`Add ${spec.label}`}
                  data-testid={`flow-rail-${kind}`}
                  className="group/row flex w-full cursor-grab items-start gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-50"
                  onDragStart={(event) => startDrag(event, kind)}
                  onClick={() => {
                    onAdd(kind);
                    setOpenId(null);
                  }}
                >
                  <Icon className="mt-0.5 size-4 shrink-0" style={{ color: kindColor(kind) }} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{spec.label}</span>
                    <span className="line-clamp-2 block text-2xs text-muted-foreground">{RAIL_BLURBS[kind]}</span>
                  </span>
                  <GripVerticalIcon
                    aria-hidden
                    className="mt-0.5 size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/row:opacity-100"
                  />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </nav>
  );
}
