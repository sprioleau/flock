"use client";

import { ChevronLeftIcon, ChevronRightIcon, ColumnsIcon, Loader2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { useEditorStore } from "@/lib/editor-store";
import { cn } from "@/lib/utils";
import { ReadOnlyEmailPreview } from "../history/ReadOnlyEmailPreview";
import { useTurnChange, type ChangedTurn, type TurnChange } from "./use-turn-change";

/*
  What one agent turn changed: the sections before and after, small in the
  chat, and the whole email side by side when opened. The arrows there flip
  through every turn of the conversation.

  The latest turn shows its pictures by itself. Older ones wait to be
  asked, since each is two whole emails to read.
*/
export function TurnChanges({ turn, allTurns, isLatest, isInProgress }: { turn: ChangedTurn; allTurns: readonly ChangedTurn[]; isLatest: boolean; isInProgress: boolean }) {
  const [openBatchId, setOpenBatchId] = useState<string | null>(null);
  const state = useTurnChange({ turn, isWanted: isLatest && !isInProgress });
  const openTurn = allTurns.find((candidate) => candidate.batchId === openBatchId);
  const cardRef = useRef<HTMLButtonElement | null>(null);
  const shouldReveal = isLatest && state.name === "ready";

  /*
    The pictures arrive a moment after the reply, when the chat has already
    scrolled to its end. The card's parent takes the revert button along.
  */
  useEffect(() => {
    if (shouldReveal) {
      cardRef.current?.parentElement?.scrollIntoView({ block: "nearest" });
    }
  }, [shouldReveal]);

  if (isInProgress || (isLatest && state.name === "missing")) {
    return null;
  }
  return (
    <>
      {state.name === "ready" ? (
        <button
          ref={cardRef}
          type="button"
          onClick={() => setOpenBatchId(turn.batchId)}
          aria-label="Compare before and after"
          className="grid w-full cursor-pointer scroll-mb-3 grid-cols-2 gap-2 rounded-lg border p-2 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="turn-before-after"
        >
          <SmallSide change={state.change} side="before" />
          <SmallSide change={state.change} side="after" />
        </button>
      ) : isLatest ? null : (
        <button
          type="button"
          onClick={() => setOpenBatchId(turn.batchId)}
          className="inline-flex w-fit cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ColumnsIcon className="size-3" aria-hidden />
          Compare before and after
        </button>
      )}
      <Dialog open={openBatchId !== null} onOpenChange={(isOpen) => setOpenBatchId(isOpen ? turn.batchId : null)}>
        {openTurn === undefined ? null : <CompareDialog turn={openTurn} allTurns={allTurns} onFlip={setOpenBatchId} onClose={() => setOpenBatchId(null)} />}
      </Dialog>
    </>
  );
}

const SIDE_NAME = { before: "Before", after: "After" } as const;

function SmallSide({ change, side }: { change: TurnChange; side: "before" | "after" }) {
  const sectionIds = change.sections[side];
  return (
    <span className="flex min-w-0 flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{SIDE_NAME[side]}</span>
      {sectionIds.length === 0 ? (
        <span className="flex min-h-16 flex-1 items-center justify-center rounded-md border border-dashed p-2 text-center text-xs text-muted-foreground">
          {side === "before" ? "Not there yet" : "Removed"}
        </span>
      ) : (
        <span className="block max-h-40 overflow-hidden rounded-md" aria-hidden>
          <ReadOnlyEmailPreview doc={change[side]} sectionIds={sectionIds} />
        </span>
      )}
    </span>
  );
}

function CompareDialog({ turn, allTurns, onFlip, onClose }: { turn: ChangedTurn; allTurns: readonly ChangedTurn[]; onFlip: (batchId: string) => void; onClose: () => void }) {
  const state = useTurnChange({ turn, isWanted: true });
  const index = allTurns.findIndex((candidate) => candidate.batchId === turn.batchId);
  const earlier = allTurns[index - 1]?.batchId;
  const later = allTurns[index + 1]?.batchId;
  const hasOthers = allTurns.length > 1;

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const next = event.key === "ArrowLeft" ? earlier : event.key === "ArrowRight" ? later : undefined;
      if (next !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        onFlip(next);
      }
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [earlier, later, onFlip]);

  return (
    <DialogContent className="flex h-[88vh] flex-col gap-3 overflow-hidden sm:max-w-5xl" data-testid="compare-dialog">
      <DialogHeader className="pr-10">
        <div className="flex items-center gap-3">
          <DialogTitle>{hasOthers ? `Change ${index + 1} of ${allTurns.length}` : "Before and after"}</DialogTitle>
          {hasOthers ? (
            <div className="flex items-center gap-1">
              <IconButtonTooltip label="Earlier change">
                <Button variant="outline" size="icon-sm" aria-label="Earlier change" disabled={earlier === undefined} onClick={() => earlier !== undefined && onFlip(earlier)}>
                  <ChevronLeftIcon />
                </Button>
              </IconButtonTooltip>
              <IconButtonTooltip label="Later change">
                <Button variant="outline" size="icon-sm" aria-label="Later change" disabled={later === undefined} onClick={() => later !== undefined && onFlip(later)}>
                  <ChevronRightIcon />
                </Button>
              </IconButtonTooltip>
            </div>
          ) : null}
        </div>
        <DialogDescription>{state.name === "ready" ? describeChange(state.change) : "The email on either side of this change."}</DialogDescription>
      </DialogHeader>
      {state.name === "ready" ? (
        <Sides key={turn.batchId} change={state.change} onClose={onClose} />
      ) : (
        <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
          {state.name === "loading" ? <Loader2Icon className="size-5 animate-spin" aria-label="Loading" /> : "This change was made to another draft. Open that draft to compare it."}
        </div>
      )}
    </DialogContent>
  );
}

function describeChange({ sections }: TurnChange): string {
  if (sections.isWholeEmail) {
    return "The email's own style changed, so every section looks different.";
  }
  const count = new Set([...sections.before, ...sections.after]).size;
  return count === 1 ? "One section changed. It is outlined below." : `${count} sections changed. They are outlined below.`;
}

function scrollToMark(pane: HTMLDivElement): boolean {
  const marked = pane.querySelector("[data-marked-section]");
  if (marked === null) {
    return false;
  }
  pane.scrollTop += marked.getBoundingClientRect().top - pane.getBoundingClientRect().top - 24;
  return true;
}

function matchScroll({ leader, follower }: { leader: HTMLDivElement; follower: HTMLDivElement }) {
  const share = leader.scrollTop / Math.max(1, leader.scrollHeight - leader.clientHeight);
  follower.scrollTop = share * (follower.scrollHeight - follower.clientHeight);
}

function Sides({ change, onClose }: { change: TurnChange; onClose: () => void }) {
  const panesRef = useRef<{ before: HTMLDivElement | null; after: HTMLDivElement | null }>({ before: null, after: null });
  /*
    The pane being scrolled leads and the other follows. Without a leader
    each would answer the other's scroll forever.
  */
  const leaderRef = useRef<"before" | "after" | null>(null);

  useEffect(() => {
    /*
      After the previews have measured themselves.
    */
    const timer = setTimeout(() => {
      const { before, after } = panesRef.current;
      if (before === null || after === null || change.sections.isWholeEmail) {
        return;
      }
      const hasMarkBefore = scrollToMark(before);
      const hasMarkAfter = scrollToMark(after);
      /*
        An added or removed section is on one side only. The other shows the
        same part of the email.
      */
      if (hasMarkAfter && !hasMarkBefore) {
        matchScroll({ leader: after, follower: before });
      } else if (hasMarkBefore && !hasMarkAfter) {
        matchScroll({ leader: before, follower: after });
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [change]);

  function follow(side: "before" | "after") {
    const leader = panesRef.current[side];
    const follower = panesRef.current[side === "before" ? "after" : "before"];
    if (leaderRef.current !== side || leader === null || follower === null) {
      return;
    }
    matchScroll({ leader, follower });
  }

  return (
    <div className="grid min-h-0 flex-1 grid-cols-2 gap-3 sm:gap-4">
      {(["before", "after"] as const).map((side) => (
        <section key={side} className="flex min-h-0 min-w-0 flex-col gap-2" aria-label={SIDE_NAME[side]}>
          <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium">{SIDE_NAME[side]}</h3>
            <UseVersionButton version={side === "before" ? change.beforeVersion : change.afterVersion} side={side} onDone={onClose} />
          </div>
          <div
            ref={(pane) => {
              panesRef.current[side] = pane;
            }}
            tabIndex={0}
            onPointerEnter={() => (leaderRef.current = side)}
            onFocus={() => (leaderRef.current = side)}
            onScroll={() => follow(side)}
            className="scrollbar-visible min-h-0 flex-1 overflow-y-auto rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ReadOnlyEmailPreview doc={change[side]} {...(change.sections.isWholeEmail ? {} : { markedSectionIds: change.sections[side] })} />
          </div>
        </section>
      ))}
    </div>
  );
}

/*
  Puts the draft back to this version. Nothing is lost: it lands as a new
  version, and undo takes it back.
*/
function UseVersionButton({ version, side, onDone }: { version: number; side: "before" | "after"; onDone: () => void }) {
  const headVersion = useEditorStore((state) => state.serverHeadVersion);
  const restoreVersion = useEditorStore((state) => state.restoreVersion);
  const showNotice = useEditorStore((state) => state.showNotice);
  const [problem, setProblem] = useState<string | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);

  async function restore() {
    setIsRestoring(true);
    setProblem(null);
    const result = await restoreVersion(version);
    setIsRestoring(false);
    if (!result.isOk) {
      setProblem(result.message);
      return;
    }
    showNotice(`Back to ${side} this change. Undo brings the rest back.`);
    onDone();
  }

  if (version === headVersion) {
    return <span className="text-xs text-muted-foreground">On the canvas now</span>;
  }
  return (
    <span className="flex items-center gap-2">
      {problem === null ? null : <span className="text-xs text-destructive">{problem}</span>}
      <Button variant="outline" size="sm" disabled={isRestoring} onClick={() => void restore()} className={cn(isRestoring && "opacity-70")}>
        Use this version
      </Button>
    </span>
  );
}
