"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { SparklesIcon } from "lucide-react";
import { useEditorStore } from "@/lib/editor-store";
import type { PresenceRosterEntry } from "@/lib/presence";
import { AgentPointer } from "../presence/AgentPointer";
import { AgentPresencePill } from "../presence/AgentPresencePill";
import { readOverlayZoom } from "../presence/overlay-zoom";
import { getAgentCursorSpot } from "./agent-cursor-spot";
import { describeAgentStep } from "./agent-step";
import { getAgentBlockPhase, useAgentCursor, type AgentCursor } from "./agent-work-store";
import { FLOCK_AGENT_COLOR, FLOCK_AGENT_NAME, FLOCK_AGENT_USER_ID } from "./flock-agent";

/*
  Flock's own cursor, the same pointer and pill the reviewing agents have,
  so it reads as another editor on the canvas: it goes to the block it is
  changing and says what it is doing there. Someone else's Flock shows too,
  from the block the server says it is editing.

  Drawn in the reviewers' overlay (PersonaCursorOverlay), whose restack pass
  keeps every pill inside the frame and off the others.
*/

const DRIFT_EVERY_MS = 1_300;
const THINKING_LABEL = "Looking it over";

/*
  Another tab's Flock. The server only announces changes to wording.
*/
function getRemoteCursor(roster: PresenceRosterEntry[], documentId: string | null): AgentCursor | null {
  const blockId = roster.find((entry) => entry.userId === FLOCK_AGENT_USER_ID && entry.isOnline)?.data.editingBlockId;
  if (documentId === null || blockId === undefined || getAgentBlockPhase(documentId, blockId) !== null) {
    return null;
  }
  return { documentId, blockId, action: "reword", state: "working", blockCount: 1 };
}

export function AgentWorkCursor({
  roster,
  layoutVersion,
  zIndex,
  onPositioned,
}: {
  roster: PresenceRosterEntry[];
  /*
    Changes when the canvas reflows.
  */
  layoutVersion: number;
  zIndex: number;
  /*
    Asks the overlay to lay the pills out again.
  */
  onPositioned: () => void;
}) {
  const documentId = useEditorStore((state) => state.documentId);
  const localCursor = useAgentCursor(documentId);
  const cursor = localCursor ?? getRemoteCursor(roster, documentId);
  const isShown = cursor !== null;
  /*
    Keeps the last words while the cursor fades out.
  */
  const [lastCursor, setLastCursor] = useState(cursor);
  if (cursor !== null && cursor !== lastCursor && !isSameCursor(cursor, lastCursor)) {
    setLastCursor(cursor);
  }
  const spoken = cursor ?? lastCursor;
  const blockId = spoken?.blockId ?? null;
  const block = useEditorStore((state) =>
    blockId === null ? undefined : state.doc[blockId as keyof typeof state.doc],
  );
  const isText = block?.type === "text";
  const isSelected = useEditorStore((state) => blockId !== null && state.selectedBlockId === blockId);
  const isWorking = isShown && cursor.state === "working";

  const [driftStep, setDriftStep] = useState(0);
  useEffect(() => {
    if (!isWorking || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    const timer = setInterval(() => setDriftStep((step) => step + 1), DRIFT_EVERY_MS);
    return () => clearInterval(timer);
  }, [isWorking]);

  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    const overlay = element?.parentElement ?? null;
    if (element === null || overlay === null) {
      return;
    }
    const target =
      blockId === null || !isShown
        ? null
        : (overlay.parentElement?.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockId)}"]`) ?? null);
    const isFirst = element.dataset.isVisible !== "true";
    if (target !== null) {
      const zoom = readOverlayZoom(overlay);
      overlay.style.setProperty("--presence-unzoom", String(1 / zoom));
      const overlayRect = overlay.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      const spot = getAgentCursorSpot({
        block: {
          left: rect.left - overlayRect.left,
          top: rect.top - overlayRect.top,
          width: rect.width,
          height: rect.height,
        },
        overlayHeight: overlayRect.height,
        driftStep,
        isText,
        isSelected,
      });
      element.dataset.tipLeft = String(spot.left / zoom);
      element.dataset.tipTop = String(spot.top / zoom);
      /*
        Appears at its first block instead of gliding in from a corner.
      */
      if (isFirst) {
        element.style.transition = "none";
      }
      element.style.transform = `translate(${spot.left / zoom}px, ${spot.top / zoom}px)`;
      if (isFirst) {
        void element.getBoundingClientRect();
        element.style.transition = "";
      }
    }
    /*
      A block that is gone (it was just removed) leaves the cursor where it
      stood.
    */
    const isVisible = isShown && (target !== null || !isFirst);
    element.dataset.isVisible = String(isVisible);
    element.style.opacity = isVisible ? "1" : "0";
    onPositioned();
  }, [blockId, isShown, isText, isSelected, driftStep, layoutVersion, onPositioned]);

  const label =
    spoken === null
      ? null
      : spoken.state === "thinking"
        ? THINKING_LABEL
        : describeAgentStep({
            action: spoken.action,
            block,
            isDone: spoken.state === "done",
            blockCount: spoken.blockCount,
          });
  /*
    New words change the pill's width.
  */
  useEffect(() => {
    onPositioned();
  }, [label, onPositioned]);

  return (
    <div
      ref={ref}
      className="flock-persona-cursor flock-agent-cursor"
      style={{ zIndex }}
      data-testid="flock-cursor"
      data-persona-slug="flock"
      data-state={cursor?.state ?? "hidden"}
    >
      <div className="flock-persona-cursor__body">
        <AgentPointer color={FLOCK_AGENT_COLOR} />
        {label !== null && (
          <span className="flock-persona-cursor__pill">
            <AgentPresencePill
              name={FLOCK_AGENT_NAME}
              color={FLOCK_AGENT_COLOR}
              icon={<SparklesIcon className="size-3 text-primary" />}
              status={label}
              isWorking={spoken?.state !== "done"}
            />
          </span>
        )}
      </div>
    </div>
  );
}

function isSameCursor(first: AgentCursor, second: AgentCursor | null): boolean {
  return (
    second !== null &&
    first.blockId === second.blockId &&
    first.action === second.action &&
    first.state === second.state &&
    first.blockCount === second.blockCount
  );
}
