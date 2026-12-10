"use client";

import { useEffect, useState, type FocusEvent, type KeyboardEvent } from "react";
import { Popover } from "@base-ui/react/popover";
import { useQuery } from "convex/react";
import { CheckIcon, PencilIcon, SparklesIcon } from "lucide-react";
import { api } from "@convex/_generated/api";
import { PersonaCheckNowButton } from "@/components/studio/personas/PersonaCheckNowButton";
import { openAgentsPanel } from "@/components/studio/agents/agents-panel-store";
import {
  getRecommendationOutcome,
  type FindingStatus,
} from "@/components/studio/personas/recommendation-outcome";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useEditorStore } from "@/lib/editor-store";
import { useArePersonasPaused } from "@/lib/personas/enabled-personas";
import { buildNextCheckLabel, usePersonaLastRunAtMs } from "@/lib/personas/persona-run-clock";
import {
  useOptionalPresenceRoster,
  useSetNickname,
  type PresenceData,
  type PresenceRosterEntry,
} from "@/lib/presence";
import { useSuggestionInboxStore } from "@/lib/suggestions/suggestion-inbox-store";
import { cn } from "@/lib/utils";
import { AgentAvatar, usePersonaAvatars, type AgentAvatarValue } from "@/components/studio/personas/AgentAvatar";
import { AgentAvatarPentagon } from "./AgentAvatarPentagon";
import { extractPersonaSlugFromPresenceUserId } from "./persona-cursor-helpers";

/*
  Phase 6.2a topbar facepile, persona-presence UX overhaul (2026-07-31):
  one avatar per ONLINE room member (self first — the presence component
  orders it that way). SHAPE ENCODES KIND: humans are circles; non-human
  collaborators — advisory personas and the chat agent — are rounded
  point-up PENTAGONS (AgentAvatarPentagon), so concurrent agent vs human
  collaborators are instantly distinguishable.

  Interactions: hovering a PERSONA avatar opens a hover card with its
  user-facing next-check line ("Checks again in about 30 seconds",
  "Checking now…", "Paused", "Waiting for changes") and its recent
  recommendations; CLICKING it opens the Agents side panel on Suggestions,
  filtered to that persona (the +N chip's agent rows do the same). Humans keep the name tooltip; clicking YOUR
  OWN avatar still opens the nickname editor.

  Renders nothing when no document/presence room is open.
*/
export function PresenceFacepile({
  maxVisibleAvatars = DEFAULT_MAX_VISIBLE_AVATARS,
}: {
  /*
    Whole avatars shown before the rest collapse into a +N chip. The toolbar
    lowers it as it narrows; the facepile never relies on a parent clip.
  */
  maxVisibleAvatars?: number;
} = {}) {
  const roster = useOptionalPresenceRoster();
  const personaSlugs = (roster ?? [])
    .filter((entry) => entry.isOnline && isPersonaEntry(entry))
    .map((entry) => extractPersonaSlugFromPresenceUserId(entry.userId))
    .filter((slug): slug is string => slug !== null);
  const avatarsBySlug = usePersonaAvatars(personaSlugs);
  if (roster === null) {
    return null;
  }
  const onlineMembers = roster.filter((entry) => entry.isOnline);
  if (onlineMembers.length === 0) {
    return null;
  }
  const { visibleMembers, hiddenMembers } = splitFacepileMembers({
    members: onlineMembers,
    maxVisibleAvatars,
  });
  const openRecommendationsForSlug = openAgentSuggestionsFromFacepile;
  return (
    <TooltipProvider>
      {/*
        No intrinsic trailing divider (owner, item 32): the header owns ALL
        group separators, so the avatar stack renders bare like every other
        toolbar control.
      */}
      <div className="flex shrink-0 items-center -space-x-1.5" data-testid="presence-facepile">
        {visibleMembers.map((entry) =>
          entry.isSelf ? (
            <SelfAvatar key={entry.userId} entry={entry} />
          ) : isPersonaEntry(entry) ? (
            <PersonaAvatar
              key={entry.userId}
              entry={entry}
              avatar={avatarsBySlug.get(
                extractPersonaSlugFromPresenceUserId(entry.userId) ?? "",
              )}
              onOpenRecommendations={openRecommendationsForSlug}
            />
          ) : (
            <MemberAvatar key={entry.userId} entry={entry} />
          ),
        )}
        {hiddenMembers.length > 0 && (
          <OverflowChip
            hiddenMembers={hiddenMembers}
            onOpenRecommendations={openRecommendationsForSlug}
          />
        )}
      </div>
    </TooltipProvider>
  );
}

const DEFAULT_MAX_VISIBLE_AVATARS = 4;

/*
  A persona avatar (or its row under the +N chip) was clicked: the Agents
  panel opens on Suggestions, filtered to that agent.
*/
export function openAgentSuggestionsFromFacepile(slug: string): void {
  openAgentsPanel({ tab: "suggestions", slug });
}

/*
  Which members get a whole avatar and which collapse into the +N chip.
  When anyone is hidden, the chip itself takes one avatar slot, so the row
  never grows past `maxVisibleAvatars` circles. You always stay visible: the
  roster lists self first and the first slot is never given up.
*/
export function splitFacepileMembers<TMember>({
  members,
  maxVisibleAvatars,
}: {
  members: TMember[];
  maxVisibleAvatars: number;
}): { visibleMembers: TMember[]; hiddenMembers: TMember[] } {
  const slots = Math.max(1, Math.floor(maxVisibleAvatars));
  if (members.length <= slots) {
    return { visibleMembers: members, hiddenMembers: [] };
  }
  const visibleCount = Math.max(1, slots - 1);
  return {
    visibleMembers: members.slice(0, visibleCount),
    hiddenMembers: members.slice(visibleCount),
  };
}

/*
  The +N chip: same footprint as an avatar. Hover or click lists who it
  stands for; an advisory persona in that list still opens its
  suggestions in the Agents panel, as its avatar would.
*/
function OverflowChip({
  hiddenMembers,
  onOpenRecommendations,
}: {
  hiddenMembers: PresenceRosterEntry[];
  onOpenRecommendations: (slug: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const count = hiddenMembers.length;
  const label = `${count} more ${count === 1 ? "person" : "people"} here`;
  return (
    <Popover.Root open={isOpen} onOpenChange={setIsOpen}>
      <Popover.Trigger
        openOnHover
        delay={200}
        className={cn(
          HUMAN_AVATAR_CLASSES,
          "cursor-pointer bg-muted type-badge font-semibold text-muted-foreground hover:bg-accent",
        )}
        aria-label={label}
        data-testid="presence-overflow-chip"
      >
        +{count}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} className="isolate z-50">
          <Popover.Popup className="z-50 w-60 rounded-md border bg-popover p-1.5 text-popover-foreground shadow-md outline-none">
            <p className="px-1.5 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">
              Also here
            </p>
            <ul className="flex flex-col">
              {hiddenMembers.map((entry) => {
                const slug = isPersonaEntry(entry)
                  ? extractPersonaSlugFromPresenceUserId(entry.userId)
                  : null;
                const row = (
                  <>
                    <span
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: entry.data.color }}
                      aria-hidden
                    />
                    <span className="min-w-0 truncate">{entry.data.name}</span>
                    {(slug !== null || entry.data.isAgent === true) && (
                      <span className="ml-auto shrink-0 type-caption text-muted-foreground">
                        AI agent
                      </span>
                    )}
                  </>
                );
                return (
                  <li key={entry.userId}>
                    {slug === null ? (
                      <div className="flex items-center gap-2 px-1.5 py-1 text-xs">{row}</div>
                    ) : (
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 rounded-sm px-1.5 py-1 text-left text-xs hover:bg-accent"
                        aria-label={`${getPresenceMemberLabel(entry)}, see its suggestions`}
                        onClick={() => {
                          setIsOpen(false);
                          onOpenRecommendations(slug);
                        }}
                      >
                        {row}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/*
  Shared avatar box: 24px, glyph typography; shape classes layer on top.
*/
const AVATAR_BASE_CLASSES =
  "relative flex size-6 shrink-0 items-center justify-center type-badge font-semibold text-white select-none";

/*
  Humans: the classic colored circle with a background ring.
*/
const HUMAN_AVATAR_CLASSES = cn(AVATAR_BASE_CLASSES, "rounded-full ring-2 ring-background");

/*
  Agents/personas: no CSS shape — the AgentAvatarPentagon SVG (first child)
  draws both the background-ring pentagon and the colored one.
*/
const AGENT_AVATAR_CLASSES = AVATAR_BASE_CLASSES;

/*
  Persona roster members (multi-agent canvas v0) carry this userId prefix.
*/
const isPersonaEntry = (entry: PresenceRosterEntry): boolean =>
  entry.userId.startsWith("persona:");

function AvatarGlyph({ entry }: { entry: PresenceRosterEntry }) {
  if (isPersonaEntry(entry)) {
    /*
      Personas show their initial like humans — their identity is a NAME, not
      "the agent" — the pentagon shape and status dot mark them as non-human.
    */
    return <>{entry.data.name.charAt(0).toUpperCase()}</>;
  }
  if (entry.data.isAgent === true) {
    return <SparklesIcon className="size-3" aria-hidden />;
  }
  return <>{entry.data.name.charAt(0).toUpperCase()}</>;
}

export function getPresenceMemberLabel(entry: PresenceRosterEntry): string {
  if (isPersonaEntry(entry)) {
    const status = entry.data.status;
    return `${entry.data.name} (AI persona)${status !== undefined ? ` — ${status}` : ""}`;
  }
  if (entry.data.isAgent === true) {
    return `${entry.data.name} (AI agent)`;
  }
  return entry.isSelf ? `${entry.data.name} (you)` : entry.data.name;
}

/*
  The persona's live lifecycle dot (bottom-right of the avatar): gray when
  idle, amber while reading (context assembly), pulsing violet while its
  analysis call is in flight. Statuses are written server-side on real state
  transitions (convex/personas.ts setPersonaStatus).
*/
function PersonaStatusDot({ status }: { status: "idle" | "reading" | "thinking" | undefined }) {
  return (
    <span
      className={cn(
        "absolute -right-px -bottom-px size-2 rounded-full ring-2 ring-background",
        status === "thinking" && "animate-pulse bg-violet-500",
        status === "reading" && "animate-pulse bg-amber-500",
        (status === "idle" || status === undefined) && "bg-muted-foreground/50",
      )}
      data-testid="persona-status-dot"
      data-status={status ?? "idle"}
      aria-hidden
    />
  );
}

/*
  A remote HUMAN or the chat agent: shape-coded avatar + name tooltip.
*/
function MemberAvatar({ entry }: { entry: PresenceRosterEntry }) {
  const isAgentShaped = entry.data.isAgent === true;
  return (
    <Tooltip>
      <TooltipTrigger
        className={isAgentShaped ? AGENT_AVATAR_CLASSES : HUMAN_AVATAR_CLASSES}
        style={isAgentShaped ? undefined : { backgroundColor: entry.data.color }}
        aria-label={getPresenceMemberLabel(entry)}
        data-testid="presence-avatar"
        data-presence-user={entry.userId}
      >
        {isAgentShaped && <AgentAvatarPentagon color={entry.data.color} />}
        <span className="relative">
          <AvatarGlyph entry={entry} />
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">{getPresenceMemberLabel(entry)}</TooltipContent>
    </Tooltip>
  );
}

/*
  An advisory persona: pentagon avatar; HOVER opens the status hover card
  (next check + recent recommendations), CLICK opens the Agents panel's
  Suggestions filtered to this persona.
*/
function PersonaAvatar({
  entry,
  avatar,
  onOpenRecommendations,
}: {
  entry: PresenceRosterEntry;
  avatar: AgentAvatarValue | undefined;
  onOpenRecommendations: (slug: string) => void;
}) {
  const [isHoverCardOpen, setIsHoverCardOpen] = useState(false);
  const slug = extractPersonaSlugFromPresenceUserId(entry.userId);
  if (slug === null) {
    return null; /* malformed persona userId — nothing sensible to render */
  }
  return (
    <Popover.Root open={isHoverCardOpen} onOpenChange={setIsHoverCardOpen}>
      <Popover.Trigger
        openOnHover
        delay={200}
        className={cn(AGENT_AVATAR_CLASSES, "cursor-pointer")}
        onClick={() => {
          setIsHoverCardOpen(false);
          onOpenRecommendations(slug);
        }}
        aria-label={`${getPresenceMemberLabel(entry)} — see its suggestions`}
        data-testid="presence-avatar"
        data-presence-user={entry.userId}
      >
        {/*
          28px over the 24px box (-inset-0.5): the outer 2px is the ring band
          that separates overlapping avatars, as the circles' ring-2 does.
        */}
        <AgentAvatar
          name={entry.data.name}
          color={entry.data.color}
          avatar={avatar}
          size={28}
          hasRing
          className="absolute -inset-0.5"
        />
        <PersonaStatusDot status={entry.data.status} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="center" sideOffset={6} className="isolate z-50">
          <Popover.Popup
            className="z-50 w-64 rounded-md border bg-popover p-3 text-popover-foreground shadow-md outline-none"
            data-testid="persona-hover-card"
          >
            <PersonaHoverCard
              slug={slug}
              name={entry.data.name}
              color={entry.data.color}
              avatar={avatar}
              status={entry.data.status}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/*
  How many recent recommendations the hover card lists.
*/
const HOVER_CARD_RECENT_LIMIT = 3;

/*
  The hover card's recent list: this agent's newest findings, each with the
  outcome the Agents panel shows for it. An outdated finding (its row says
  so, or the controller found it outdated before Convex caught up) reads
  Outdated, not Pending, so the card never claims a suggestion is waiting
  while the panel says the agent has nothing.
*/
export function buildHoverCardRecommendations<
  Row extends {
    findingId: string;
    personaSlug: string;
    status: FindingStatus;
    isActionable: boolean;
  },
>({
  rows,
  slug,
  outdatedIds,
}: {
  rows: readonly Row[];
  slug: string;
  outdatedIds: readonly string[];
}): { row: Row; outcome: ReturnType<typeof getRecommendationOutcome> }[] {
  return rows
    .filter((row) => row.personaSlug === slug)
    .slice(0, HOVER_CARD_RECENT_LIMIT)
    .map((row) => ({
      row,
      outcome: getRecommendationOutcome({
        ...row,
        isOutdated: outdatedIds.includes(row.findingId),
      }),
    }));
}

/*
  Hover-card body — mounts only while the card is open, so its queries and
  the 1s countdown tick cost nothing the rest of the time. The next-check
  line derives from the local run clock (persona-run-clock.ts) + the
  registry cooldown — user-facing words only, zero presence writes.
*/
function PersonaHoverCard({
  slug,
  name,
  color,
  avatar,
  status,
}: {
  slug: string;
  name: string;
  color: string;
  avatar: AgentAvatarValue | undefined;
  status: PresenceData["status"];
}) {
  const documentId = useEditorStore((state) => state.documentId);
  const arePersonasPaused = useArePersonasPaused();
  const lastRunAtMs = usePersonaLastRunAtMs({ documentId, slug });
  const personaRows = useQuery(api.personas.getPersonasBySlugs, { slugs: [slug] });
  const findingRows = useQuery(
    api.personaFindings.listFindingsForDocument,
    documentId !== null ? { documentId } : "skip",
  );
  /*
    The controller's outdated verdict, so a finding a later edit made moot
    reads Outdated here exactly as it does in the Agents panel even before
    its row's "outdated" status reaches Convex.
  */
  const outdatedIds = useSuggestionInboxStore((state) => state.outdatedIds);

  /*
    Local 1s tick so "Checks again in about Ns" counts down while visible.
  */
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const intervalId = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(intervalId);
  }, []);

  const nextCheckLabel = buildNextCheckLabel({
    isPaused: arePersonasPaused,
    personaStatus: status,
    lastRunAtMs,
    cooldownSeconds: personaRows?.[0]?.cooldownSeconds ?? null,
    nowMs,
  });
  const recentRows = buildHoverCardRecommendations({
    rows: findingRows ?? [],
    slug,
    outdatedIds,
  });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <AgentAvatar name={name} color={color} avatar={avatar} size="xs" />
        <p className="min-w-0 truncate text-sm font-medium">{name}</p>
        <span className="ml-auto shrink-0 rounded-full border px-1.5 py-px type-badge text-muted-foreground">
          AI agent
        </span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground" data-testid="persona-next-check">
          {nextCheckLabel}
        </p>
        <PersonaCheckNowButton
          documentId={documentId}
          personaSlugs={[slug]}
          personaNames={[name]}
        />
      </div>
      <div>
        <p className="type-caption font-medium text-foreground/80">Recent recommendations</p>
        {findingRows === undefined ? (
          <p className="mt-1 type-caption text-muted-foreground">Loading…</p>
        ) : recentRows.length === 0 ? (
          <p className="mt-1 type-caption text-muted-foreground">Nothing suggested yet.</p>
        ) : (
          <ul className="mt-1 flex flex-col gap-1">
            {recentRows.map(({ row, outcome }) => {
              return (
                <li
                  key={row.findingId}
                  className="flex items-center gap-1.5"
                  data-testid="persona-hover-recommendation"
                  data-outcome={outcome.label}
                >
                  <span className="min-w-0 flex-1 truncate text-xs">{row.title}</span>
                  <span
                    className={cn(
                      "shrink-0 rounded-full border px-1.5 py-px type-badge",
                      outcome.className,
                    )}
                    {...(outcome.description !== undefined ? { title: outcome.description } : {})}
                  >
                    {outcome.label}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <p className="type-caption text-muted-foreground">Click to see its suggestions</p>
    </div>
  );
}

/*
  Your own avatar: click opens the display-name editor popover.
*/
function SelfAvatar({ entry }: { entry: PresenceRosterEntry }) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <Popover.Root open={isOpen} onOpenChange={setIsOpen}>
      <Popover.Trigger
        className={cn(HUMAN_AVATAR_CLASSES, "cursor-pointer hover:brightness-110")}
        style={{ backgroundColor: entry.data.color }}
        title="Your account"
        aria-label={`${getPresenceMemberLabel(entry)} — your display name`}
        data-testid="presence-avatar-self"
      >
        <AvatarGlyph entry={entry} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} className="isolate z-50">
          <Popover.Popup className="z-50 w-56 rounded-md border bg-popover p-3 text-popover-foreground shadow-md outline-none">
            <DisplayNameRow name={entry.data.name} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/*
  The display name as a CLICK-TO-EDIT row: the name reads as text beside a
  pencil, and only the pencil turns it into a field. What this replaced was an
  always-open input with a Save button, which made a popover you opened just to
  see who you are look like a form you had abandoned half-finished.

  ONE piece of state carries the mode: `draftName` is null when not editing, so
  a field with no draft — or a draft with no field — cannot exist. The draft is
  seeded when editing STARTS rather than when the popover opens, because the
  roster name can change underneath us (another tab of this browser renames and
  the cross-tab sync adopts it — see presence.tsx).

  Exported for its unit test, which calls it as a plain function; nothing else
  imports it.
*/
export function DisplayNameRow({ name }: { name: string }) {
  const setNickname = useSetNickname();
  const [draftName, setDraftName] = useState<string | null>(null);
  const isEditing = draftName !== null;

  function startEditing(): void {
    setDraftName(name);
  }

  function submitName(): void {
    if (draftName === null) {
      return;
    }
    const trimmed = draftName.trim();
    /*
      Emptying the box is how you get your auto-generated name back: the
      presence layer treats "" as "drop the nickname override" and falls back to
      the session-derived adjective-animal name (setNickname in presence.tsx).
      This branch is FIRST and unconditional so the equality test below can
      never swallow it — a person whose name is already the derived one still
      means "clear the override" when they submit an empty field, and the
      override may well be set to that same string.
    */
    if (trimmed.length === 0) {
      setNickname("");
      setDraftName(null);
      return;
    }
    /*
      An unchanged name spends a presence write to say nothing. The write path
      already skips byte-identical payloads (presence.tsx), but it should not
      have to: the name is right here to compare against.
    */
    if (trimmed !== name) {
      setNickname(trimmed);
    }
    setDraftName(null);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Enter") {
      event.preventDefault();
      submitName();
      return;
    }
    if (event.key === "Escape") {
      /*
        Escape belongs to the FIELD first, and taking it needs both calls:
        Base UI's dismiss hook listens for Escape on the document (bubble
        phase) as well as on the popup, so one press would otherwise abandon
        the edit AND close the whole popover.
      */
      event.preventDefault();
      event.stopPropagation();
      setDraftName(null);
    }
  }

  /*
    The field opens prefilled, so put the caret after the existing name rather
    than wherever focus() happens to leave it — the usual edit is a tweak to
    the end of a name, not a replacement of the whole thing.
  */
  function handleFocus(event: FocusEvent<HTMLInputElement>): void {
    const end = event.currentTarget.value.length;
    event.currentTarget.setSelectionRange(end, end);
  }

  return (
    <div className="flex flex-col gap-1">
      {/*
        Prose rather than a <label>: there is no field for it to point at until
        the pencil is chosen, so the input carries its own accessible name.
      */}
      <p className="text-xs font-medium">Display name</p>
      <div className="flex items-center gap-1.5">
        {isEditing ? (
          <Input
            aria-label="Display name"
            value={draftName}
            onChange={(event) => setDraftName(event.target.value)}
            onKeyDown={handleKeyDown}
            onFocus={handleFocus}
            maxLength={40}
            autoFocus
            className="h-8 text-sm"
            data-testid="presence-nickname-input"
          />
        ) : (
          <p className="min-w-0 flex-1 truncate text-sm">{name}</p>
        )}
        {/*
          Icon-only, so the label is the whole accessible name of the action.
        */}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={isEditing ? "Save display name" : "Edit display name"}
          onClick={isEditing ? submitName : startEditing}
        >
          {isEditing ? <CheckIcon aria-hidden /> : <PencilIcon aria-hidden />}
        </Button>
      </div>
    </div>
  );
}
