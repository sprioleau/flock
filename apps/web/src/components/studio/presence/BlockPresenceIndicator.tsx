"use client";

import { useEffect, useRef, useState } from "react";
import { SparklesIcon } from "lucide-react";
import { AgentAvatar, usePersonaAvatars } from "@/components/studio/personas/AgentAvatar";
import { FINDING_DWELL_MS } from "@/lib/personas/finding-presentation";
import { useOptionalPresenceRoster, type PresenceRosterEntry } from "@/lib/presence";
import { useEditorStore } from "@/lib/editor-store";
import { cn } from "@/lib/utils";
import { useAgentBlockPhase } from "../agent-work/agent-work-store";
import { AgentEditingTag } from "../agent-work/AgentEditingTag";
import { AgentOutline } from "../agent-work/AgentOutline";
import { FLOCK_GRADIENT, getAgentGradient } from "../agent-work/turning-gradient";
import { extractPersonaSlugFromPresenceUserId } from "./persona-cursor-helpers";

/*
  Phase 6.2a block-level "someone is here" chrome (merge-notify part 1), two
  strengths per remote ONLINE room member:

   - EDITING (`data.editingBlockId` = this block): solid 2px border in their
     color + a name tag riding the block's top edge; an agent gets the
     turning gradient (agent-work/AgentOutline) instead of a border.
   - SELECTED (`data.selectedBlockId` = this block, any block type): the
     LIGHTER sibling treatment — same border/tag family at reduced opacity,
     never pulsing. A user who both selected AND is editing this block gets
     only the stronger editing treatment (no double chrome).

  PERSONA SELECTIONS ARE DELAYED (owner feedback 2026-07-31 — the legible
  wander → dwell → select → post flow): when a persona's presence
  `selectedBlockId` lands on this block (the runner points it at its top
  finding's target), the selected treatment appears only after
  FINDING_DWELL_MS of local receipt time — while the persona's cursor is
  visibly dwell-hovering the block — so the SELECT beat lands as its own
  moment, just before the recommendation card posts. Still 100% the
  presence-level selection mechanism (same data, same chrome, same room);
  only the reveal timing is gated, and the human's local selection state is
  never touched. Human selections stay instant.

  MERGE-NOTIFY: pure indication — it never blocks interaction
  (pointer-events-none) and stays visually SECONDARY to local selection: it
  sits below BlockShell's z-10 selection ring, and while the block is locally
  selected only the name tags render (the border yields to the ring).
*/

/*
  Which persona selections on this block have finished their dwell delay.
  Local-receipt timing (~createdAtMs + mutation latency ≈ the cursor's
  server-stamped dwell clock — cosmetically consistent across tabs): one
  timeout per newly-seen persona selection; a selection that moves away and
  comes back dwells again.
*/
function useRevealedPersonaSelections({
  personaUserIds,
}: {
  personaUserIds: readonly string[];
}): ReadonlySet<string> {
  const signature = personaUserIds.join("\n");
  const [revealState, setRevealState] = useState<{
    signature: string;
    revealedUserIds: ReadonlySet<string>;
  }>({ signature, revealedUserIds: new Set() });
  /*
    Render-time state adjustment (the codebase's document-switch pattern): a
    selection that ended is forgotten immediately, so a later re-selection
    of this block dwells again.
  */
  if (revealState.signature !== signature) {
    const currentUserIds = new Set(signature === "" ? [] : signature.split("\n"));
    setRevealState({
      signature,
      revealedUserIds: new Set(
        [...revealState.revealedUserIds].filter((userId) => currentUserIds.has(userId)),
      ),
    });
  }
  const timersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const currentUserIds = new Set(signature === "" ? [] : signature.split("\n"));
    const timers = timersRef.current;
    /*
      A selection that ended cancels its pending reveal timer.
    */
    for (const [userId, timerId] of [...timers]) {
      if (!currentUserIds.has(userId)) {
        window.clearTimeout(timerId);
        timers.delete(userId);
      }
    }
    /*
      One dwell timer per newly-seen persona selection. (An already-revealed
      id may re-arm a timer after roster churn — its fire is a no-op.)
    */
    for (const userId of currentUserIds) {
      if (timers.has(userId)) {
        continue;
      }
      const timerId = window.setTimeout(() => {
        timers.delete(userId);
        setRevealState((previous) =>
          previous.revealedUserIds.has(userId)
            ? previous
            : {
                ...previous,
                revealedUserIds: new Set([...previous.revealedUserIds, userId]),
              },
        );
      }, FINDING_DWELL_MS);
      timers.set(userId, timerId);
    }
  }, [signature]);

  /*
    Unmount: drop every pending reveal timer.
  */
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  return revealState.revealedUserIds;
}

/*
  The chat agent's fixed presence user id (AGENT_PRESENCE_USER_ID in
  convex/presence.ts).
*/
const CHAT_AGENT_PRESENCE_USER_ID = "agent";
/*
  Sits on email pixels, which ignore the app theme, so it is the primary
  indigo in both themes.
*/
const CHAT_AGENT_COLOR = "var(--primary)";

export function BlockPresenceIndicator({
  blockId,
  isLocallySelected,
  isSection = false,
  isImage = false,
}: {
  blockId: string;
  isLocallySelected: boolean;
  /*
    A section's border spans the email content width, like its selection
    outline, rather than the full-bleed band the frame clips.
  */
  isSection?: boolean;
  isImage?: boolean;
}) {
  const roster = useOptionalPresenceRoster();
  const documentId = useEditorStore((state) => state.documentId);
  /*
    This tab's own chat agent, known the moment it names the block.
  */
  const localAgentPhase = useAgentBlockPhase(documentId, blockId);

  /*
    Persona selections pointed at THIS block (candidates for the delayed
    reveal). Computed before any early return so hook order stays stable.
  */
  const pendingPersonaUserIds = (roster ?? []).flatMap((entry) => {
    const isPersonaSelectionHere =
      extractPersonaSlugFromPresenceUserId(entry.userId) !== null &&
      entry.isOnline &&
      entry.data.selectedBlockId === blockId &&
      entry.data.editingBlockId !== blockId;
    return isPersonaSelectionHere ? [entry.userId] : [];
  });
  const revealedPersonaUserIds = useRevealedPersonaSelections({
    personaUserIds: pendingPersonaUserIds,
  });
  /*
    Thumbnails for personas on this block. Same query args on every block
    share one subscription, so this stays one read per canvas.
  */
  const personaSlugsHere = (roster ?? []).flatMap((entry) => {
    const slug = extractPersonaSlugFromPresenceUserId(entry.userId);
    const isOnThisBlock =
      entry.data.selectedBlockId === blockId || entry.data.editingBlockId === blockId;
    return slug !== null && entry.isOnline && isOnThisBlock ? [slug] : [];
  });
  const avatarsBySlug = usePersonaAvatars(personaSlugsHere);

  const visitors: Array<{ entry: PresenceRosterEntry; isEditingHere: boolean }> = [];
  for (const entry of roster ?? []) {
    if (entry.isSelf || !entry.isOnline) {
      continue;
    }
    /*
      The server's echo of the edit this tab is already showing.
    */
    if (localAgentPhase !== null && entry.userId === CHAT_AGENT_PRESENCE_USER_ID) {
      continue;
    }
    if (entry.data.editingBlockId === blockId) {
      visitors.push({ entry, isEditingHere: true });
    } else if (entry.data.selectedBlockId === blockId) {
      const isPersonaEntry = extractPersonaSlugFromPresenceUserId(entry.userId) !== null;
      if (isPersonaEntry && !revealedPersonaUserIds.has(entry.userId)) {
        continue; /* persona selection still inside its dwell beat */
      }
      visitors.push({ entry, isEditingHere: false });
    }
  }
  const outlinePhase = localAgentPhase === "settled" ? null : localAgentPhase;
  if (visitors.length === 0 && outlinePhase === null) {
    return null;
  }
  /*
    Editing outranks selecting for the (single) border.
  */
  const primary = visitors.find((visitor) => visitor.isEditingHere) ?? visitors.at(0);
  const isRemoteAgentEditing =
    primary !== undefined && primary.isEditingHere && primary.entry.data.isAgent === true;
  /*
    A picture's edge is its own, a section's is the content width, and a
    selected block already has an outline standing there.
  */
  const shouldStandOff = !isImage && !isSection && !isLocallySelected;
  const labelled = visitors.filter((visitor) => !(isRemoteAgentEditing && outlinePhase === null && visitor === primary));
  return (
    <div
      className={cn(
        "pointer-events-none absolute z-[5]",
        /*
          Drawn inside the block so the frame edge never clips a stroke.
        */
        isSection
          ? "inset-y-0 inset-x-[max(0px,calc(50%-var(--email-content-width,600px)/2))]"
          : "inset-0",
      )}
      aria-hidden
      data-testid="block-presence-indicator"
    >
      {/*
        An agent at work shows even on the block the user has selected, which
        is usually the one they asked it to change.
      */}
      {outlinePhase !== null ? (
        <AgentOutline phase={outlinePhase} gradient={FLOCK_GRADIENT} shouldStandOff={shouldStandOff} />
      ) : (
        isRemoteAgentEditing && (
          <AgentOutline
            phase="working"
            gradient={
              primary.entry.userId === CHAT_AGENT_PRESENCE_USER_ID
                ? FLOCK_GRADIENT
                : getAgentGradient(primary.entry.data.color)
            }
            shouldStandOff={shouldStandOff}
          />
        )
      )}
      {primary !== undefined && !isLocallySelected && !isRemoteAgentEditing && outlinePhase === null && (
        <div
          className={cn(
            "absolute inset-0 rounded-[3px] border-2",
            !primary.isEditingHere && "opacity-40",
          )}
          style={{ borderColor: primary.entry.data.color }}
          data-presence-strength={primary.isEditingHere ? "editing" : "selected"}
        />
      )}
      {outlinePhase !== null ? (
        <AgentEditingTag name="Flock" color={CHAT_AGENT_COLOR} phase={outlinePhase} />
      ) : (
        isRemoteAgentEditing && (
          <AgentEditingTag
            name={primary.entry.data.name}
            color={primary.entry.data.color}
            icon={
              extractPersonaSlugFromPresenceUserId(primary.entry.userId) === null ? undefined : (
                <AgentAvatar
                  name={primary.entry.data.name}
                  color={primary.entry.data.color}
                  avatar={avatarsBySlug.get(extractPersonaSlugFromPresenceUserId(primary.entry.userId) ?? "")}
                  size={14}
                />
              )
            }
          />
        )
      )}
      <div className="absolute -top-2.5 right-1 flex max-w-full gap-1">
        {labelled.map(({ entry, isEditingHere }) => (
          <span
            key={entry.userId}
            className={cn(
              "flex items-center gap-0.5 truncate rounded-sm px-1 py-px type-badge text-white",
              !isEditingHere && "opacity-70",
            )}
            style={{ backgroundColor: entry.data.color }}
            data-testid="block-presence-label"
            data-presence-strength={isEditingHere ? "editing" : "selected"}
          >
            {extractPersonaSlugFromPresenceUserId(entry.userId) !== null ? (
              <AgentAvatar
                name={entry.data.name}
                color={entry.data.color}
                avatar={avatarsBySlug.get(extractPersonaSlugFromPresenceUserId(entry.userId) ?? "")}
                size={12}
              />
            ) : (
              entry.data.isAgent === true && <SparklesIcon className="size-2.5 shrink-0" />
            )}
            {entry.data.isAgent === true && isEditingHere
              ? `${entry.data.name} is editing`
              : entry.data.name}
          </span>
        ))}
      </div>
    </div>
  );
}
