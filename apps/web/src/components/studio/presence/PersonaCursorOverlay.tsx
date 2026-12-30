"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import { useEditorStore } from "@/lib/editor-store";
import {
  useOptionalPresenceRoster,
  type PresenceData,
  type PresenceRosterEntry,
} from "@/lib/presence";
import {
  buildAgentPresenceStatus,
  resolveAgentFocus,
  summarizeDocument,
  summarizeTargetBlock,
  type AgentDocumentSummary,
  type AgentPresencePhase,
} from "@/lib/agent-presence-status";
import {
  buildFindingHoverAnchor,
  buildReadingLaneX,
  extractPersonaSlugFromPresenceUserId,
  getMsUntilPresentationPhaseChange,
  getPresentationPhase,
  stackPresencePills,
  type FindingPresentationPhase,
  type PresencePillBox,
} from "./persona-cursor-helpers";
import { AgentPointer } from "./AgentPointer";
import { AgentPresencePill } from "./AgentPresencePill";
import { usePersonaAvatars, type AgentAvatarValue } from "@/components/studio/personas/AgentAvatar";
import { getClampedOutlineRect, getEmailContentBounds } from "./outline-geometry";
import { readOverlayZoom } from "./overlay-zoom";
import { resolvePointerPosition } from "./PointerPresenceOverlay";
import { AgentWorkCursor } from "../agent-work/AgentWorkCursor";
import { useAgentHandoffFlight } from "./useAgentHandoffFlight";
import "./pointer-presence.css";

/*
  Multi-agent canvas v1 — simulated persona mouse cursors (owner spec
  2026-07-30, overriding the proposal §3.5 chip recommendation: literal
  cursor glyphs matching the human remote-cursor grammar, with a
  thinking/status badge at the cursor that rhymes with the facepile's
  PersonaStatusDot).

  Approved presence direction (2026-12, replacing the 2026-08-25 bird glyph
  and hover chip): a 56px pointer in the agent's color (AgentPointer), an
  always-on borderless pill below-right of the tip with the agent's
  thumbnail, name and a live status string (lib/agent-presence-status.ts)
  and a 2px outline in the agent's color on the block it is working on.
  When several agents cluster, pills stack instead of covering each other
  (stackPresencePills) and pointers keep a stable z order (sorted by slug).
  The human cursors keep their own arrow and tag (PointerPresenceOverlay).

  CHOREOGRAPHY IS 100% CLIENT-SIDE — zero new presence writes. The driver
  signals are shared reactive state on every collaborator's client:

  - the persona's `status` in the presence roster (written server-side on
    state TRANSITIONS only by the existing runner: reading → thinking →
    idle, convex/personas.ts setPersonaStatus — §3.5 cost rule);
  - the document's open findings (personaFindings.listOpenFindings —
    identical rows in every tab; dismiss/apply/stale-prune remove a row
    reactively everywhere at once).

  Per online persona, the cursor's activity derives as:

  1. status "reading"  → a RANDOMIZED walk over the local `[data-block-id]`
     blocks: random start block, jittered hop cadence, occasional two-block
     skips, and per-hop pose scatter (owner feedback 2026-07-31: personas
     must never "perform the same motions at the same time" — plain
     Math.random per tab is the accepted trade against cross-tab identical
     walks; the walk is presentation smoothing over the runner's real
     context-assembly phase either way). Amber pulsing badge.
  2. status "thinking" → parks at its current spot, violet pulsing badge
     (a real pending LLM call — the facepile's thinking treatment).
  3. idle + a FRESH open finding (its presentation window, measured from the
     server-stamped createdAtMs, still open — same verdict in every tab):
     the legible found-something flow (owner feedback 2026-07-31) —
       a. DWELL beat (first FINDING_DWELL_MS): the cursor hovers AROUND the
          finding's first target block, wandering gently near a
          deterministic anchor hashed from the finding id;
       b. SELECT beat (the rest of the window): the cursor tucks to the
          block's top-right corner while the persona's presence-level
          selection chrome appears on the block
          (BlockPresenceIndicator's delayed persona treatment) and,
          moments later, the finding's card posts
          (FINDING_CARD_REVEAL_MS gate in use-persona-advisors).
     The beats share the server-stamped clock, so every tab agrees.
  4. otherwise → fades out (released). Owner rule (2026-07-31): cursors fade
     whenever the persona is not actively looking at something — a finding
     staying OPEN no longer keeps its cursor camped on the target; the
     presentation window ends and the cursor fades while the card remains.
     Dismissing/applying a finding mid-presentation also reaches here
     reactively in all tabs.

  All motion is CSS interpolation between these sparse logical anchors
  (~1.2s glide, slower than the humans' 180ms tracking so it reads as
  attention, not telemetry). No LLM calls, no timers server-side, and the
  human PointerPresenceOverlay is untouched — personas never write the
  `pointer` presence field at all.
*/

type FindingRow = FunctionReturnType<typeof api.personaFindings.listOpenFindings>[number];

type PersonaStatus = NonNullable<PresenceData["status"]>;

/*
  What the cursor is doing right now (drives target, status and testids).
*/
type PersonaCursorActivity = "reading" | "thinking" | "dwelling" | "selecting" | "hidden";

/*
  The run phase the status string is built from. "queued" and "failed" are
  not exposed by the backend yet (presence only carries idle, reading and
  thinking), so they never come out of this mapping today.
*/
const PHASE_BY_ACTIVITY: Record<Exclude<PersonaCursorActivity, "hidden">, AgentPresencePhase> = {
  reading: "reading",
  thinking: "checking",
  dwelling: "suggesting",
  selecting: "done",
};

/*
  Pill geometry in screen pixels (pointer-presence.css keeps the same
  numbers): fully below and to the right of the pointer, never tucked into
  it (owner reference: Figma-style multiplayer cursors, 8 Dec 2026). The
  34px pointer's outlined body ends about 26px right and 28px down from its
  tip, so the pill's small-radius top-left corner starts 3px past that and
  points back at the pointer. Then a gap between stacked pills and the
  margin kept from the overlay's right edge when a pill slides left to fit.
*/
const PILL_OFFSET_LEFT_PX = 29;
const PILL_OFFSET_TOP_PX = 30;
const PILL_STACK_GAP_PX = 4;
const PILL_EDGE_MARGIN_PX = 8;

/*
  The solid part of a 34px pointer, measured from its tip: what another
  agent's pill must not cover.
*/
const POINTER_HIT_SIZE_PX = 26;

/*
  How far the outline sits outside the block, in screen pixels.
*/
const OUTLINE_OUTSET_PX = 4;

/*
  A logical cursor anchor — the same shape the human pointer payload uses.
*/
interface PersonaCursorTarget {
  blockId: string | null;
  x: number;
  y: number;
}

/*
  ---------------------------------------------------------------------------
  Choreography parameters (owner feedback 2026-07-31: de-synchronized,
  randomized persona motion; per-tab Math.random is the accepted trade)
  ---------------------------------------------------------------------------
*/

/*
  Reading-walk hop cadence bounds, jittered per hop (≥300ms per §5.4).
*/
const READING_HOP_MIN_MS = 650;
const READING_HOP_MAX_MS = 1_250;

/*
  Random pre-walk delay so two personas' first hops never coincide.
*/
const READING_START_DELAY_MAX_MS = 600;

/*
  Chance a hop skips ahead two blocks (a scan, not a metronome).
*/
const READING_DOUBLE_HOP_CHANCE = 0.3;

/*
  Per-hop pose scatter: x around the persona's lane, y inside the block.
*/
const READING_POSE_X_JITTER = 0.06;
const READING_POSE_Y_MIN = 0.32;
const READING_POSE_Y_MAX = 0.58;
const READING_POSE_Y_DEFAULT = 0.45;

/*
  Dwell-beat wander: cadence + reach around the finding's hashed anchor.
*/
const DWELL_WANDER_MIN_MS = 620;
const DWELL_WANDER_MAX_MS = 950;
const DWELL_WANDER_RANGE = 0.09;

/*
  Where the cursor tucks once it SELECTS the found block — the block's
  top-right corner, right beside the presence name tag that appears with the
  selection chrome. Deterministic so every tab sees the same select pose.
*/
const SELECTING_POSE_X = 0.88;
const SELECTING_POSE_Y = 0.16;

/*
  Keep cursor anchors comfortably inside the anchor rect.
*/
function clampAnchorFraction(fraction: number): number {
  return Math.min(0.94, Math.max(0.06, fraction));
}

export function PersonaCursorOverlay() {
  const roster = useOptionalPresenceRoster();
  const documentId = useEditorStore((state) => state.documentId);
  /*
    Shares the subscription with use-persona-advisors' identical query —
    Convex dedupes watchers, so this costs no extra server reads.
  */
  const findingRows = useQuery(
    api.personaFindings.listOpenFindings,
    documentId !== null ? { documentId } : "skip",
  );
  if (roster === null) {
    return null; /* no presence room (no document open / no provider) */
  }
  return <PersonaCursorLayer roster={roster} findingRows={findingRows ?? []} />;
}

/*
  Several agents at once: read every visible pill's resting box (from the
  cursor's TARGET position, not its mid-glide one), keep each inside the
  overlay (the whole cursor parks further left near the right edge), then stack the ones
  that would still cover each other.
*/
function restackPresencePills(overlayElement: HTMLElement): void {
  const zoom = readOverlayZoom(overlayElement);
  const overlayWidthPx = overlayElement.getBoundingClientRect().width;
  const cursorElements = overlayElement.querySelectorAll<HTMLElement>(".flock-persona-cursor");
  const pills: PresencePillBox[] = [];
  const pointers: PresencePillBox[] = [];
  const shiftsBySlug = new Map<string, number>();
  for (const cursorElement of cursorElements) {
    const pillElement = cursorElement.querySelector<HTMLElement>(".flock-persona-cursor__pill");
    const tipLeft = Number(cursorElement.dataset.tipLeft);
    const tipTop = Number(cursorElement.dataset.tipTop);
    const slug = cursorElement.dataset.personaSlug;
    if (
      pillElement === null ||
      slug === undefined ||
      cursorElement.dataset.isVisible !== "true" ||
      !Number.isFinite(tipLeft) ||
      !Number.isFinite(tipTop)
    ) {
      continue;
    }
    const pillRect = pillElement.getBoundingClientRect();
    const tipLeftPx = tipLeft * zoom;
    const restingLeftPx = tipLeftPx + PILL_OFFSET_LEFT_PX;
    const maxLeftPx = overlayWidthPx - PILL_EDGE_MARGIN_PX - pillRect.width;
    /*
      The pill always sits below and right of the pointer, like a label
      trailing the cursor's tail. Near the overlay's right edge the whole
      cursor (pointer and pill together) parks further left so the pill
      still fits; sliding only the pill pushed it under the pointer and
      read as detached.
    */
    const leftPx = Math.max(PILL_EDGE_MARGIN_PX, Math.min(restingLeftPx, maxLeftPx));
    const shiftPx = leftPx - restingLeftPx;
    shiftsBySlug.set(slug, shiftPx);
    pointers.push({
      id: slug,
      left: tipLeftPx + shiftPx,
      top: tipTop * zoom,
      width: POINTER_HIT_SIZE_PX,
      height: POINTER_HIT_SIZE_PX,
    });
    pills.push({
      id: slug,
      left: leftPx,
      top: tipTop * zoom + PILL_OFFSET_TOP_PX,
      width: pillRect.width,
      height: pillRect.height,
    });
  }
  const offsets = stackPresencePills({ pills, pointers, gapPx: PILL_STACK_GAP_PX });
  for (const cursorElement of cursorElements) {
    const slug = cursorElement.dataset.personaSlug ?? "";
    /*
      A cursor that is fading out keeps its place, or its pill would slide
      back past the edge on the way.
    */
    if (!offsets.has(slug)) {
      continue;
    }
    cursorElement.style.setProperty("--cursor-shift-x", `${shiftsBySlug.get(slug) ?? 0}px`);
    cursorElement.style.setProperty("--pill-offset-y", `${offsets.get(slug) ?? 0}px`);
  }
}

function PersonaCursorLayer({
  roster,
  findingRows,
}: {
  roster: PresenceRosterEntry[];
  findingRows: FindingRow[];
}) {
  const [layoutVersion, setLayoutVersion] = useState(0);
  const canvasRootRef = useRef<HTMLElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const restackFrameRef = useRef<number | null>(null);

  /*
    STABLE ref callback — same contract as PointerPresenceOverlay (an inline
    callback would detach during commits exactly when cursors position).
  */
  const attachOverlayElement = useCallback((element: HTMLDivElement | null): void => {
    overlayRef.current = element;
    canvasRootRef.current = element?.parentElement ?? null;
  }, []);

  /*
    Re-anchor on local layout shifts (viewport toggle, reflow, block churn).
  */
  useEffect(() => {
    const canvasRoot = canvasRootRef.current;
    if (canvasRoot === null) {
      return;
    }
    const observer = new ResizeObserver(() => setLayoutVersion((version) => version + 1));
    observer.observe(canvasRoot);
    return () => observer.disconnect();
  }, []);

  /*
    Each cursor asks for a restack after it moves; one frame batches them
    all, so the pills are laid out against every cursor's new target.
  */
  const requestRestack = useCallback((): void => {
    if (restackFrameRef.current !== null) {
      return;
    }
    restackFrameRef.current = window.requestAnimationFrame(() => {
      restackFrameRef.current = null;
      if (overlayRef.current !== null) {
        restackPresencePills(overlayRef.current);
      }
    });
  }, []);
  useEffect(() => {
    return () => {
      if (restackFrameRef.current !== null) {
        window.cancelAnimationFrame(restackFrameRef.current);
        restackFrameRef.current = null;
      }
    };
  }, []);

  const doc = useEditorStore((state) => state.doc);
  const documentSummary = useMemo(() => summarizeDocument(Object.values(doc)), [doc]);

  const personaCursors = roster
    .flatMap((entry) => {
      const slug = extractPersonaSlugFromPresenceUserId(entry.userId);
      if (slug === null || !entry.isOnline) {
        return [];
      }
      /*
        listOpenFindings is newest-first → `find` = the persona's most recent
        open finding. Rows whose target list is empty can't anchor a hover.
        (A re-affirming runner pass refreshes an open row's createdAtMs, which
        re-opens its presentation window — the persona really did just look at
        it again.)
      */
      const finding =
        findingRows.find((row) => row.personaSlug === slug && row.targetBlockIds.length > 0) ??
        null;
      const anchor = finding !== null ? buildFindingHoverAnchor(finding.findingId) : null;
      return [
        {
          userId: entry.userId,
          slug,
          name: entry.data.name,
          color: entry.data.color,
          status: (entry.data.status ?? "idle") as PersonaStatus,
          findingBlockId: finding?.targetBlockIds[0] ?? null,
          findingCreatedAtMs: finding?.createdAtMs ?? 0,
          findingAnchorX: anchor?.x ?? 0,
          findingAnchorY: anchor?.y ?? 0,
          suggestionCount: findingRows.filter((row) => row.personaSlug === slug).length,
        },
      ];
    })
    /*
      Stable z order: sorted by slug, so pointers never swap layers as the
      roster reorders.
    */
    .sort((first, second) => (first.slug < second.slug ? -1 : first.slug > second.slug ? 1 : 0));

  const avatarsBySlug = usePersonaAvatars(personaCursors.map((cursor) => cursor.slug));

  return (
    <div
      ref={attachOverlayElement}
      className="flock-pointer-overlay"
      aria-hidden
      data-testid="persona-cursor-overlay"
    >
      {personaCursors.map((cursor, index) => (
        <PersonaCursor
          key={cursor.userId}
          slug={cursor.slug}
          name={cursor.name}
          color={cursor.color}
          status={cursor.status}
          findingBlockId={cursor.findingBlockId}
          findingCreatedAtMs={cursor.findingCreatedAtMs}
          findingAnchorX={cursor.findingAnchorX}
          findingAnchorY={cursor.findingAnchorY}
          suggestionCount={cursor.suggestionCount}
          documentSummary={documentSummary}
          layoutVersion={layoutVersion}
          avatar={avatarsBySlug.get(cursor.slug)}
          zIndex={index + 1}
          onPositioned={requestRestack}
        />
      ))}
      {/*
        Flock's own cursor shares the layer, so its pill stacks with theirs.
      */}
      <AgentWorkCursor
        roster={roster}
        layoutVersion={layoutVersion}
        zIndex={personaCursors.length + 1}
        onPositioned={requestRestack}
      />
    </div>
  );
}

/*
  The logical anchor for the current activity, resolved against the LOCAL
  DOM (same local-layout philosophy as the human overlay). Null → hidden.
*/
function resolveActivityTarget({
  activity,
  slug,
  walkStartFraction,
  walkStepTotal,
  walkPoseX,
  walkPoseY,
  wanderX,
  wanderY,
  findingBlockId,
  findingAnchorX,
  findingAnchorY,
  overlayElement,
  lastTarget,
}: {
  activity: PersonaCursorActivity;
  slug: string;
  /*
    This reading phase's random start position, as a 0..1 fraction of the block list.
  */
  walkStartFraction: number;
  /*
    Blocks advanced since the walk started (hops may skip — see the walk effect).
  */
  walkStepTotal: number;
  /*
    Per-hop pose scatter: x offset around the persona's lane, y inside the block.
  */
  walkPoseX: number;
  walkPoseY: number;
  /*
    Dwell-beat wander offsets around the finding's hashed anchor.
  */
  wanderX: number;
  wanderY: number;
  findingBlockId: string | null;
  findingAnchorX: number;
  findingAnchorY: number;
  overlayElement: HTMLElement;
  lastTarget: PersonaCursorTarget | null;
}): PersonaCursorTarget | null {
  if (activity === "dwelling" && findingBlockId !== null) {
    /*
      Hover AROUND the found block: gentle wander near the deterministic
      anchor — the visible "it found something there" dwell.
    */
    return {
      blockId: findingBlockId,
      x: clampAnchorFraction(findingAnchorX + wanderX),
      y: clampAnchorFraction(findingAnchorY + wanderY),
    };
  }
  if (activity === "selecting" && findingBlockId !== null) {
    return { blockId: findingBlockId, x: SELECTING_POSE_X, y: SELECTING_POSE_Y };
  }
  const blockElements =
    overlayElement.parentElement?.querySelectorAll<HTMLElement>("[data-block-id]") ?? null;
  if (activity === "reading") {
    if (blockElements === null || blockElements.length === 0) {
      return null;
    }
    const startIndex = Math.floor(walkStartFraction * blockElements.length) % blockElements.length;
    const blockElement = blockElements[(startIndex + walkStepTotal) % blockElements.length];
    const blockId = blockElement?.dataset.blockId ?? null;
    if (blockId === null) {
      return null;
    }
    /*
      Stable per-persona horizontal lane (so two walking personas don't
      stack) + per-hop scatter so no two hops strike the same pose.
    */
    return {
      blockId,
      x: clampAnchorFraction(buildReadingLaneX(slug) + walkPoseX),
      y: walkPoseY,
    };
  }
  if (activity === "thinking") {
    if (lastTarget !== null) {
      return lastTarget; /* park where the walk left off */
    }
    const firstBlockId = blockElements?.[0]?.dataset.blockId ?? null;
    return firstBlockId !== null
      ? { blockId: firstBlockId, x: 0.5, y: 0.4 }
      : { blockId: null, x: 0.5, y: 0.15 };
  }
  return null;
}

/*
  The finding's live presentation phase (dwell → select → closed) as a tiny
  external "clock store": the snapshot derives the phase from the
  server-stamped createdAtMs and the subscription arms one timeout for the
  next phase boundary — no ticking, no render-time clock reads. Every tab
  agrees on the beats because the timestamp is server-stamped; findings that
  arrive already old (e.g. this tab loaded later) read as closed from the
  first render. `findingCreatedAtMs` 0 = no finding (always closed).
*/
function usePresentationPhase({
  findingCreatedAtMs,
}: {
  findingCreatedAtMs: number;
}): FindingPresentationPhase {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      let timerId: number | null = null;
      const armPhaseTimer = (): void => {
        const delayMs = getMsUntilPresentationPhaseChange({
          findingCreatedAtMs,
          nowMs: Date.now(),
        });
        if (delayMs === null) {
          return; /* closed — nothing will change */
        }
        /*
          Re-arm after firing: covers both the dwell → select boundary and a
          future-stamped createdAtMs (clock skew) that keeps reading as open.
        */
        timerId = window.setTimeout(() => {
          onStoreChange();
          armPhaseTimer();
        }, delayMs);
      };
      armPhaseTimer();
      return () => {
        if (timerId !== null) {
          window.clearTimeout(timerId);
        }
      };
    },
    [findingCreatedAtMs],
  );
  const getPhaseSnapshot = useCallback(
    () => getPresentationPhase({ findingCreatedAtMs, nowMs: Date.now() }),
    [findingCreatedAtMs],
  );
  return useSyncExternalStore(subscribe, getPhaseSnapshot, () => "closed" as const);
}

function PersonaCursor({
  slug,
  name,
  color,
  status,
  findingBlockId,
  findingCreatedAtMs,
  findingAnchorX,
  findingAnchorY,
  suggestionCount,
  documentSummary,
  layoutVersion,
  avatar,
  zIndex,
  onPositioned,
}: {
  avatar: AgentAvatarValue | undefined;
  suggestionCount: number;
  documentSummary: AgentDocumentSummary;
  zIndex: number;
  /*
    Asks the layer to restack every pill against the new targets.
  */
  onPositioned: () => void;
  slug: string;
  name: string;
  color: string;
  status: PersonaStatus;
  /*
    Primitive fields (not the row object) so effects key on values.
  */
  findingBlockId: string | null;
  findingCreatedAtMs: number;
  findingAnchorX: number;
  findingAnchorY: number;
  layoutVersion: number;
}) {
  const cursorRef = useRef<HTMLDivElement | null>(null);
  const outlineRef = useRef<HTMLDivElement | null>(null);
  const hasEverPositionedRef = useRef(false);
  /*
    The block the agent is on right now: it names the status string
    ("Testing 2 links") and carries the outline.
  */
  const [targetBlockId, setTargetBlockId] = useState<string | null>(null);
  const lastTargetRef = useRef<PersonaCursorTarget | null>(null);

  /*
    A live run's reading phase drives the walk clock. Each phase restarts
    (render-time state adjustment on the isReading edge) with a FRESH random
    plan: the start block is re-rolled (walkPlanRef, lazily seeded in the
    positioning effect, cleared by the walk effect's cleanup) and every hop
    re-rolls its own stride, cadence, and pose — so two personas reading at
    once never mirror each other (owner feedback 2026-07-31).
  */
  const isReading = status === "reading";
  const walkPlanRef = useRef<{ startFraction: number } | null>(null);
  const [walk, setWalk] = useState<{
    isReading: boolean;
    stepTotal: number;
    poseX: number;
    poseY: number;
  }>({ isReading, stepTotal: 0, poseX: 0, poseY: READING_POSE_Y_DEFAULT });
  if (walk.isReading !== isReading) {
    setWalk({ isReading, stepTotal: 0, poseX: 0, poseY: READING_POSE_Y_DEFAULT });
  }
  useEffect(() => {
    if (!isReading) {
      return;
    }
    let timerId: number | null = null;
    const scheduleNextHop = (delayMs: number): void => {
      timerId = window.setTimeout(() => {
        setWalk((current) => ({
          ...current,
          stepTotal:
            current.stepTotal + (Math.random() < READING_DOUBLE_HOP_CHANCE ? 2 : 1),
          poseX: (Math.random() * 2 - 1) * READING_POSE_X_JITTER,
          poseY:
            READING_POSE_Y_MIN + Math.random() * (READING_POSE_Y_MAX - READING_POSE_Y_MIN),
        }));
        scheduleNextHop(
          READING_HOP_MIN_MS + Math.random() * (READING_HOP_MAX_MS - READING_HOP_MIN_MS),
        );
      }, delayMs);
    };
    /*
      Random initial delay: two personas whose runs start together still
      take their first hops at different moments.
    */
    scheduleNextHop(Math.random() * READING_START_DELAY_MAX_MS);
    return () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      walkPlanRef.current = null; /* next reading phase re-rolls its start */
    };
  }, [isReading]);

  /*
    A live run (reading/thinking) outranks the presentation; back to idle
    the cursor plays the found-something beats for its newest finding while
    the presentation window is open — dwell-hover first, then select — and
    fades when the window closes (owner: fade whenever the persona is not
    actively looking at something).
  */
  const presentationPhase = usePresentationPhase({ findingCreatedAtMs });
  const activity: PersonaCursorActivity =
    status === "reading"
      ? "reading"
      : status === "thinking"
        ? "thinking"
        : findingBlockId !== null && presentationPhase !== "closed"
          ? presentationPhase === "dwell"
            ? "dwelling"
            : "selecting"
          : "hidden";

  /*
    Dwell-beat wander: small random offsets around the hashed anchor on a
    jittered cadence — the CSS glide turns them into a continuous hover.
  */
  const isDwelling = activity === "dwelling";
  const [wander, setWander] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  useEffect(() => {
    if (!isDwelling) {
      return;
    }
    let timerId: number | null = null;
    const scheduleNextWander = (): void => {
      timerId = window.setTimeout(
        () => {
          setWander({
            x: (Math.random() * 2 - 1) * DWELL_WANDER_RANGE,
            y: (Math.random() * 2 - 1) * DWELL_WANDER_RANGE,
          });
          scheduleNextWander();
        },
        DWELL_WANDER_MIN_MS + Math.random() * (DWELL_WANDER_MAX_MS - DWELL_WANDER_MIN_MS),
      );
    };
    scheduleNextWander();
    return () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      setWander({ x: 0, y: 0 }); /* the select pose starts from the anchor */
    };
  }, [isDwelling]);

  useLayoutEffect(() => {
    const cursorElement = cursorRef.current;
    const outlineElement = outlineRef.current;
    const overlayElement = cursorElement?.parentElement ?? null;
    if (cursorElement === null || outlineElement === null || overlayElement === null) {
      return;
    }
    /*
      Lazily seed this reading phase's random start block (layout effects
      run before the walk effect on the first reading render).
    */
    if (activity === "reading" && walkPlanRef.current === null) {
      walkPlanRef.current = { startFraction: Math.random() };
    }
    const target = resolveActivityTarget({
      activity,
      slug,
      walkStartFraction: walkPlanRef.current?.startFraction ?? 0,
      walkStepTotal: walk.stepTotal,
      walkPoseX: walk.poseX,
      walkPoseY: walk.poseY,
      wanderX: wander.x,
      wanderY: wander.y,
      findingBlockId,
      findingAnchorX,
      findingAnchorY,
      overlayElement,
      lastTarget: lastTargetRef.current,
    });
    const screenPosition =
      target !== null ? resolvePointerPosition({ pointer: target, overlayElement }) : null;
    /*
      resolvePointerPosition measures in screen pixels; inside a zoomed
      draft frame the overlay's own pixels are screen pixels / zoom.
    */
    const zoom = readOverlayZoom(overlayElement);
    overlayElement.style.setProperty("--presence-unzoom", String(1 / zoom));
    const position =
      screenPosition !== null
        ? { left: screenPosition.left / zoom, top: screenPosition.top / zoom }
        : null;
    const isFirstPosition = !hasEverPositionedRef.current;
    if (position !== null) {
      lastTargetRef.current = target;
      cursorElement.dataset.tipLeft = String(position.left);
      cursorElement.dataset.tipTop = String(position.top);
      const transform = `translate(${position.left}px, ${position.top}px)`;
      if (isFirstPosition) {
        /*
          Materialize at the first known position instead of gliding in from
          the overlay origin (the human overlay's exact trick).
        */
        hasEverPositionedRef.current = true;
        cursorElement.style.transition = "none";
        cursorElement.style.transform = transform;
        void cursorElement.getBoundingClientRect();
        cursorElement.style.transition = "";
      } else {
        cursorElement.style.transform = transform;
      }
    }
    /*
      The outline hugs the target block, a few pixels outside it.
    */
    const blockElement =
      target?.blockId !== null && target?.blockId !== undefined
        ? overlayElement.parentElement?.querySelector<HTMLElement>(
            `[data-block-id="${CSS.escape(target.blockId)}"]`,
          ) ?? null
        : null;
    const isOutlined = position !== null && blockElement !== null;
    if (blockElement !== null && position !== null) {
      const overlayRect = overlayElement.getBoundingClientRect();
      /*
        Clamped to the email's content column (the same width the user's
        selection outline stops at), so a full-width block keeps all four
        strokes inside the email. Clamping to the overlay alone let a
        full-bleed section's outline run out to the card's edges, where the
        frame clipped its right side.
      */
      const canvasRoot = blockElement.closest<HTMLElement>("[data-dnd-canvas-root]");
      const rootRect = canvasRoot?.getBoundingClientRect() ?? overlayRect;
      const declaredContentWidth =
        canvasRoot === null
          ? Number.NaN
          : Number.parseFloat(
              getComputedStyle(canvasRoot).getPropertyValue("--email-content-width"),
            );
      const rootScale =
        canvasRoot !== null && canvasRoot.offsetWidth > 0
          ? rootRect.width / canvasRoot.offsetWidth
          : zoom;
      const outlineRect = getClampedOutlineRect({
        block: blockElement.getBoundingClientRect(),
        bounds: getEmailContentBounds({
          root: rootRect,
          overlay: overlayRect,
          contentWidth: Number.isFinite(declaredContentWidth)
            ? declaredContentWidth * rootScale
            : null,
        }),
        outset: OUTLINE_OUTSET_PX,
      });
      const outlineTransform = `translate(${(outlineRect.left - overlayRect.left) / zoom}px, ${(outlineRect.top - overlayRect.top) / zoom}px)`;
      const width = `${(outlineRect.right - outlineRect.left) / zoom}px`;
      const height = `${(outlineRect.bottom - outlineRect.top) / zoom}px`;
      if (outlineElement.dataset.hasPosition !== "true") {
        outlineElement.dataset.hasPosition = "true";
        outlineElement.style.transition = "none";
        outlineElement.style.transform = outlineTransform;
        outlineElement.style.width = width;
        outlineElement.style.height = height;
        void outlineElement.getBoundingClientRect();
        outlineElement.style.transition = "";
      } else {
        outlineElement.style.transform = outlineTransform;
        outlineElement.style.width = width;
        outlineElement.style.height = height;
      }
    }
    outlineElement.style.opacity = isOutlined ? "1" : "0";
    const isVisible = position !== null;
    cursorElement.style.opacity = isVisible ? "1" : "0";
    /*
      Read by the layer's pill restack: only visible pills take up room.
    */
    cursorElement.dataset.isVisible = String(isVisible);
    const nextTargetBlockId = isVisible ? (target?.blockId ?? null) : null;
    if (nextTargetBlockId !== targetBlockId) {
      setTargetBlockId(nextTargetBlockId);
    }
    onPositioned();
  }, [
    activity,
    slug,
    walk.stepTotal,
    walk.poseX,
    walk.poseY,
    wander.x,
    wander.y,
    findingBlockId,
    findingAnchorX,
    findingAnchorY,
    layoutVersion,
    targetBlockId,
    onPositioned,
  ]);

  const targetBlock = useEditorStore((state) =>
    targetBlockId !== null ? state.doc[targetBlockId as keyof typeof state.doc] : undefined,
  );
  const presenceStatus =
    activity !== "hidden"
      ? buildAgentPresenceStatus({
          phase: PHASE_BY_ACTIVITY[activity],
          focus: resolveAgentFocus({ slug, name }),
          target: summarizeTargetBlock(targetBlock),
          document: documentSummary,
          suggestionCount,
        })
      : null;

  /*
    A new status changes the pill's width: restack so it still fits and
    clears its neighbours.
  */
  const statusLabel = presenceStatus?.label ?? null;
  useEffect(() => {
    onPositioned();
  }, [statusLabel, onPositioned]);

  /*
    Handing a suggestion to the inbox: this same cursor makes the trip, so
    while it is away the overlay draws nothing for it.
  */
  const { launch, flightRef } = useAgentHandoffFlight({ slug, cursorRef });
  const body = (
    <div className="flock-persona-cursor__body">
      <AgentPointer color={color} />
      {presenceStatus !== null && (
        <span className="flock-persona-cursor__pill">
          <AgentPresencePill
            name={name}
            color={color}
            avatar={avatar}
            status={presenceStatus.label}
            isWorking={presenceStatus.isWorking}
          />
        </span>
      )}
    </div>
  );

  return (
    <>
      <div
        ref={outlineRef}
        className="flock-persona-outline"
        style={{ borderColor: color }}
        data-testid="persona-outline"
        data-persona-slug={slug}
      />
      <div
        ref={cursorRef}
        className="flock-persona-cursor"
        style={{ zIndex }}
        data-testid="persona-cursor"
        data-persona-slug={slug}
        data-activity={activity}
        data-is-flying={launch !== null}
      >
        {launch === null && body}
      </div>
      {launch !== null &&
        createPortal(
          <div
            ref={flightRef}
            aria-hidden
            className="flock-persona-flight"
            style={{ transform: `translate(${launch.start.x}px, ${launch.start.y}px)` }}
            data-testid="persona-cursor-flight"
            data-persona-slug={slug}
          >
            {body}
          </div>,
          document.body,
        )}
    </>
  );
}
