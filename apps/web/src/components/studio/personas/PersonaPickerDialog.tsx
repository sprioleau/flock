"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { PauseIcon, PlayIcon, PlusIcon } from "lucide-react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import {
  replaceEnabledPersonaSlug,
  setPersonaEnabled,
  setPersonasPaused,
  useArePersonasPaused,
  useEnabledPersonaSlugs,
} from "@/lib/personas/enabled-personas";
import {
  MAX_PERSONA_MARKDOWN_LENGTH,
  parsePersonaMarkdown,
  parsePersonaMarkdownToForm,
  serializePersonaForm,
  validatePersonaMarkdown,
  type PersonaFormModel,
} from "@/lib/personas/parse-persona-markdown";
import { formatCheckFrequency } from "@/lib/personas/check-frequency";
import { getOrCreateSessionId } from "@/lib/session";
import { AgentAvatar, type AgentAvatarValue } from "./AgentAvatar";
import {
  AgentThumbnailField,
  useUploadAgentThumbnail,
  type AgentThumbnailDraft,
} from "./AgentThumbnailField";
import { cn } from "@/lib/utils";
import { PERSONA_COLOR_PALETTE } from "@/lib/personas/persona-colors";

/*
  Multi-agent canvas — the agent settings dialog (opened from the Agents
  side panel's roster: a row opens that agent, "Create agent" opens the
  blank form) listing every registry persona with an enable toggle. Enablement is browser-session-scoped localStorage
  (enabled-personas.ts); enabled personas join the open document's facepile
  and review settled edits (use-persona-advisors.ts).

  v1 (proposal §6 item 9, owner-directed shape): personas are edited through
  a STRUCTURED FORM — labeled fields over the markdown, never raw markdown
  in the UI. parse-persona-markdown.ts owns the lossless markdown ⇄ form
  mapping; markdown stays the storage/interchange format. Built-ins are
  copy-on-edit — saving forks a session copy (`user/<sessionId>/<base>`)
  that shadows the built-in in this session's picker; "Reset to default"
  deletes the copy. Either way the enabled slug follows the row that defines
  the persona (replaceEnabledPersonaSlug), so the runner's next turn reads
  the saved markdown straight from the registry.

  Create-from-scratch: the "Create agent" affordance opens the SAME
  structured form, blank, with placeholder guidance teaching the format's
  spirit ("What you watch for" / "How you respond"). Creating inserts a
  session-owned advisory row (slug `user/<sessionId>/<slugified-name>`,
  server-side collision handling) and enables it for this browser
  immediately. Created personas are ordinary registry rows — they join the
  facepile, runner, findings, and watch scopes with zero persona-conditional
  code — and carry a Delete affordance instead of Reset (no built-in behind
  them).
*/

/*
  What the dialog shows when it opens: an agent's definition (view), the
  same agent's form (edit) or a blank form for a new agent (create).
*/
export type PersonaPickerMode = "view" | "edit" | "create";

export interface PersonaPickerDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /*
    The agent selected on open (the Agents panel row that was clicked);
    null or unknown selects the first agent.
  */
  initialSlug?: string | null;
  initialMode?: PersonaPickerMode;
}

export const PERSONA_DETAIL_SCROLL_REGION_CLASS_NAME =
  "min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6";

export function PersonaPickerDialog({
  isOpen,
  onOpenChange,
  initialSlug = null,
  initialMode = "view",
}: PersonaPickerDialogProps) {
  /*
    Anonymous session id (localStorage). Read only while the dialog is open
    — opening is a user gesture, so this never runs during SSR/hydration
    (window is always live here; the presence provider's pattern).
  */
  const sessionId = isOpen ? getOrCreateSessionId() : null;

  const personas = useQuery(
    api.personas.listPersonas,
    isOpen && sessionId !== null ? { sessionId } : "skip",
  );
  const seedBuiltInPersonas = useMutation(api.personas.seedBuiltInPersonas);
  const enabledSlugs = useEnabledPersonaSlugs();
  const [isCreateFormOpen, setIsCreateFormOpen] = useState(initialMode === "create");
  const [selectedSlug, setSelectedSlug] = useState<string | null>(initialSlug);
  const [editingPersonaSlug, setEditingPersonaSlug] = useState<string | null>(
    initialMode === "edit" ? initialSlug : null,
  );
  /*
    Re-seeded from the entry point each time the dialog OPENS (render-time
    adjustment on the isOpen edge), so a second row click lands on that row
    rather than wherever the last visit left off.
  */
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setIsCreateFormOpen(initialMode === "create");
      setSelectedSlug(initialSlug);
      setEditingPersonaSlug(initialMode === "edit" ? initialSlug : null);
    }
  }
  const selectedPersona =
    personas?.find((persona) => persona.slug === selectedSlug) ?? personas?.[0] ?? null;

  /*
    Idempotent built-in seed on first open (insert-if-missing; never overwrites).
  */
  useEffect(() => {
    if (isOpen) {
      seedBuiltInPersonas({}).catch((error: unknown) => {
        console.error("[personas] built-in seed failed:", error);
      });
    }
  }, [isOpen, seedBuiltInPersonas]);

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent
        size="workspace"
        className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0"
        data-testid="persona-picker"
      >
        <DialogHeader className="px-6 pt-6 pb-5">
          <DialogTitle>Agent settings</DialogTitle>
          <DialogDescription>
            Advisory teammates that review your edits and leave suggestions. Enabled agents join
            the document&apos;s facepile while you work.
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 min-w-0 overflow-hidden border-t sm:grid-cols-[minmax(13rem,0.36fr)_minmax(0,0.64fr)]">
          <aside className="flex min-h-0 min-w-0 flex-col border-b sm:border-b-0 sm:border-r">
            <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
              <p className="text-xs font-medium text-muted-foreground">Your agents</p>
              <span className="text-xs tabular-nums text-muted-foreground">
                {personas?.length ?? 0}
              </span>
            </div>
            <div className="px-3 pt-3">
              <PersonasPausedToggle />
            </div>
            <div
              className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3"
              role="list"
              aria-label="Agents"
            >
              {personas === undefined || sessionId === null ? (
                <p className="py-4 text-center text-xs text-muted-foreground">Loading agents…</p>
              ) : personas.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">No agents yet.</p>
              ) : (
                personas.map((persona) => (
                  <PersonaRow
                    key={persona.slug}
                    persona={persona}
                    isEnabled={enabledSlugs.includes(persona.slug)}
                    isSelected={!isCreateFormOpen && selectedPersona?.slug === persona.slug}
                    onSelect={() => {
                      setIsCreateFormOpen(false);
                      setEditingPersonaSlug(null);
                      setSelectedSlug(persona.slug);
                    }}
                  />
                ))
              )}
            </div>
            {sessionId !== null && (
              <div className="border-t p-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full gap-1.5"
                  /*
                    No pressed fill (a style no other button uses): the open
                    form is shown by the right pane's own heading instead.
                  */
                  aria-expanded={isCreateFormOpen}
                  onClick={() => setIsCreateFormOpen((current) => !current)}
                  data-testid="persona-create-button"
                >
                  <PlusIcon />
                  Create agent
                </Button>
              </div>
            )}
          </aside>
          <section className="flex min-h-0 min-w-0 flex-col overflow-hidden" data-testid="persona-detail">
            <div className="shrink-0 border-b px-4 pt-4 pb-4 sm:px-6" data-testid="persona-detail-summary">
              <p className="text-xs font-medium text-muted-foreground">
                {isCreateFormOpen ? "New agent" : "Selected agent"}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {isCreateFormOpen
                  ? "Create a teammate with a focused job and clear review guidelines."
                  : "Choose an agent to see what it checks and how often."}
              </p>
              {!isCreateFormOpen && selectedPersona !== null && (
                <div
                  className="mt-4 flex items-center gap-2.5"
                  data-testid="persona-detail-header"
                >
                  <AgentAvatar
                    name={selectedPersona.name}
                    color={selectedPersona.color}
                    avatar={selectedPersona.avatar}
                    size="md"
                  />
                  <h3 className="min-w-0 truncate text-base font-medium">
                    {selectedPersona.name}
                  </h3>
                  <span className="rounded-full border px-1.5 py-px text-xs text-muted-foreground">
                    {selectedPersona.capabilityMode}
                  </span>
                  {editingPersonaSlug !== selectedPersona.slug && (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      className="ml-auto shrink-0"
                      onClick={() => setEditingPersonaSlug(selectedPersona.slug)}
                      data-testid={`persona-edit-${selectedPersona.slug}`}
                    >
                      Edit
                    </Button>
                  )}
                </div>
              )}
            </div>
            <div className={PERSONA_DETAIL_SCROLL_REGION_CLASS_NAME} data-testid="persona-detail-scroll">
              {sessionId === null ? (
                <p className="py-8 text-center text-xs text-muted-foreground">Loading session…</p>
              ) : isCreateFormOpen ? (
                <PersonaCreateForm
                  sessionId={sessionId}
                  onClose={() => {
                    setIsCreateFormOpen(false);
                    setSelectedSlug(null);
                  }}
                />
              ) : selectedPersona === null ? (
                <p className="rounded-md border border-dashed p-8 text-center text-xs text-muted-foreground">
                  Select an agent to view its settings.
                </p>
              ) : (
                <PersonaDefinition
                  key={selectedPersona.slug}
                  persona={selectedPersona}
                  sessionId={sessionId}
                  isEditing={editingPersonaSlug === selectedPersona.slug}
                  onClose={() => setEditingPersonaSlug(null)}
                  onSaved={(savedSlug) => setSelectedSlug(savedSlug)}
                />
              )}
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/*
  The credit-conservation pause: stops the persona watcher from calling
  /api/personas at all (zero Gemini spend — for demos especially) WITHOUT
  disabling any personas. Enablement, open findings, and editing stay fully
  functional; presence just goes idle. Persisted per browser beside the
  enablement list.
*/
export function PersonasPausedToggle() {
  const arePersonasPaused = useArePersonasPaused();
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 rounded-md border px-3 py-2",
        arePersonasPaused && "border-amber-500/40 bg-amber-500/10",
      )}
      data-testid="personas-paused-toggle"
    >
      <div className="min-w-0">
        <p className="text-xs font-medium">
          {arePersonasPaused ? "Recommendations paused" : "Recommendations active"}
        </p>
        <p className="text-xs text-muted-foreground">
          {arePersonasPaused
            ? "Agents stay on but stop checking until you resume."
            : "Pause all agents. They stay on but stop checking until you resume."}
        </p>
      </div>
      <Button
        variant="outline"
        size="xs"
        className="shrink-0 gap-1"
        onClick={() => setPersonasPaused(!arePersonasPaused)}
        data-testid="personas-paused-button"
      >
        {arePersonasPaused ? <PlayIcon /> : <PauseIcon />}
        {arePersonasPaused ? "Resume" : "Pause"}
      </Button>
    </div>
  );
}

export interface PersonaPayload {
  slug: string;
  name: string;
  color: string;
  capabilityMode: "advisory";
  personaMarkdown: string;
  cooldownSeconds: number;
  /*
    Optional in the payload (see convex/personas.ts); undefined ⇒ built-in.
  */
  isBuiltIn?: boolean;
  /*
    True ⇒ created from scratch by this session (deletable, no built-in behind it).
  */
  isUserCreated?: boolean;
  /*
    Thumbnail (images resolved to a URL). Absent: the initial on the color.
  */
  avatar?: AgentAvatarValue;
}

interface PersonaRowProps {
  persona: PersonaPayload;
  isEnabled: boolean;
  isSelected: boolean;
  onSelect: () => void;
}

export function getPersonaListMetadata(
  persona: Pick<PersonaPayload, "capabilityMode" | "cooldownSeconds">,
  description: string | null,
): string {
  return description ?? `${persona.capabilityMode} · ${formatCheckFrequency(persona.cooldownSeconds).toLowerCase()}`;
}

export function PersonaRow({ persona, isEnabled, isSelected, onSelect }: PersonaRowProps) {
  const parsed = parsePersonaMarkdown(persona.personaMarkdown);
  const isUserCreated = persona.isUserCreated === true;
  const isCustomized = persona.isBuiltIn === false && !isUserCreated;
  const metadata = getPersonaListMetadata(persona, parsed.description);

  return (
    <div
      className={cn(
        "rounded-lg border transition-colors",
        isSelected ? "border-primary bg-primary/10" : "hover:bg-muted/50",
      )}
      data-testid={`persona-row-${persona.slug}`}
      role="listitem"
    >
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <AgentAvatar name={persona.name} color={persona.color} avatar={persona.avatar} size="sm" />
        <button
          type="button"
          onClick={onSelect}
          className="min-w-0 flex-1 cursor-pointer text-left"
          aria-label={`Edit ${persona.name}`}
          aria-current={isSelected ? "true" : undefined}
        >
          {/*
            The name gets the whole first line; the pills sit on the line
            below beside the description, and the DESCRIPTION is what
            truncates. Pills beside the name used to cut it to "Tone P…".
          */}
          <p className="truncate text-sm font-medium" title={persona.name}>
            {persona.name}
          </p>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
            <span className="shrink-0 rounded-full border px-1.5 py-px text-xs text-muted-foreground">
              {persona.capabilityMode}
            </span>
            {isCustomized && (
              <span
                className="shrink-0 rounded-full border border-primary/30 bg-primary/10 px-1.5 py-px text-xs text-primary"
                data-testid={`persona-customized-badge-${persona.slug}`}
              >
                customized
              </span>
            )}
            {isUserCreated && (
              <span
                className="shrink-0 rounded-full border border-primary/30 bg-primary/10 px-1.5 py-px text-xs text-primary"
                data-testid={`persona-created-badge-${persona.slug}`}
              >
                created by you
              </span>
            )}
            <p className="min-w-0 truncate text-xs text-muted-foreground" title={metadata}>
              {metadata}
            </p>
          </div>
        </button>
        <PersonaToggle slug={persona.slug} name={persona.name} isEnabled={isEnabled} />
      </div>
    </div>
  );
}

interface PersonaDefinitionProps {
  persona: PersonaPayload;
  sessionId: string;
  isEditing: boolean;
  onClose: () => void;
  /*
    A save may land on a new slug (copy-on-edit of a built-in). The picker
    follows it so the saved agent stays selected.
  */
  onSaved: (savedSlug: string) => void;
}

/*
  The expanded definition. Read mode renders the parsed behavior text as
  labeled prose (no frontmatter or fences on screen); edit mode is the
  structured form. Reset to default (copies of built-ins only) deletes the
  session copy and swaps enablement back to the pristine built-in; created
  personas get Delete instead (there is no built-in to fall back to).
*/
function PersonaDefinition({
  persona,
  sessionId,
  isEditing,
  onClose,
  onSaved,
}: PersonaDefinitionProps) {
  const resetPersonaToBuiltIn = useMutation(api.personas.resetPersonaToBuiltIn);
  const deletePersona = useMutation(api.personas.deletePersona);
  const [isRemoving, setIsRemoving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isUserCreated = persona.isUserCreated === true;
  const isSessionOwned = persona.isBuiltIn === false;

  const formModel = useMemo(
    () => parsePersonaMarkdownToForm(persona.personaMarkdown),
    [persona.personaMarkdown],
  );

  const handleReset = async () => {
    setIsRemoving(true);
    setErrorMessage(null);
    try {
      const { builtInSlug } = await resetPersonaToBuiltIn({ slug: persona.slug, sessionId });
      replaceEnabledPersonaSlug({ fromSlug: persona.slug, toSlug: builtInSlug });
    } catch (error: unknown) {
      console.error("[personas] reset to default failed:", error);
      setErrorMessage("Could not reset this persona. Please try again.");
      setIsRemoving(false);
    }
    /*
      On success this row unmounts (the built-in un-shadows) — no state to restore.
    */
  };

  const handleDelete = async () => {
    setIsRemoving(true);
    setErrorMessage(null);
    try {
      await deletePersona({ slug: persona.slug, sessionId });
      setPersonaEnabled({ slug: persona.slug, isEnabled: false });
    } catch (error: unknown) {
      console.error("[personas] delete failed:", error);
      setErrorMessage("Could not delete this agent. Please try again.");
      setIsRemoving(false);
    }
    /*
      On success this row unmounts (the row is gone) — no state to restore.
    */
  };

  if (isEditing) {
    return (
      <PersonaEditForm
        persona={persona}
        initialModel={formModel}
        isCustomized={isSessionOwned}
        sessionId={sessionId}
        onClose={onClose}
        onSaved={onSaved}
      />
    );
  }

  return (
    <div className="mt-1.5">
      <PersonaDefinitionView persona={persona} model={formModel} />
      <div className="mt-1.5 flex items-center gap-1.5">
        {isSessionOwned && !isUserCreated && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={isRemoving}
            onClick={() => void handleReset()}
            data-testid={`persona-reset-${persona.slug}`}
          >
            Reset to default
          </Button>
        )}
        {isUserCreated && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="text-destructive hover:text-destructive"
            disabled={isRemoving}
            onClick={() => void handleDelete()}
            data-testid={`persona-delete-${persona.slug}`}
          >
            {isRemoving ? "Deleting…" : "Delete"}
          </Button>
        )}
        {errorMessage !== null && <p className="type-caption text-destructive">{errorMessage}</p>}
      </div>
    </div>
  );
}

/*
  Persona instructions are authored as Markdown. react-markdown renders the
  full document structure without enabling raw HTML, so custom/community
  instructions cannot inject executable markup into the settings dialog.
*/
const PERSONA_MARKDOWN_COMPONENTS: Components = {
  a: ({ children, ...props }) => (
    <a {...props} target="_blank" rel="noreferrer" className="underline underline-offset-2">
      {children}
    </a>
  ),
  code: ({ children, ...props }) => (
    <code {...props} className="rounded bg-background/60 px-1 text-[0.9em]">
      {children}
    </code>
  ),
  h1: ({ children }) => <p className={PERSONA_PROSE_HEADING_CLASS_NAME}>{children}</p>,
  h2: ({ children }) => <p className={PERSONA_PROSE_HEADING_CLASS_NAME}>{children}</p>,
  h3: ({ children }) => <p className={PERSONA_PROSE_HEADING_CLASS_NAME}>{children}</p>,
  h4: ({ children }) => <p className={PERSONA_PROSE_HEADING_CLASS_NAME}>{children}</p>,
  ul: ({ children }) => <ul className="list-disc space-y-1.5 pl-5 marker:text-muted-foreground">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal space-y-1.5 pl-5 marker:text-muted-foreground">{children}</ol>,
  li: ({ children }) => <li className="pl-1">{children}</li>,
};

/*
  Agent settings reading typography (owner: the instructions read too small
  and cramped). Scoped to this panel, nothing else renders persona markdown:
  14px body at a 1.6 line height, 8px between paragraphs and lists, 6px
  between list items, lists indented 20px, and section headings with 20px
  above and 8px below.
*/
export const PERSONA_PROSE_CLASS_NAME =
  "space-y-2 text-sm leading-[1.6] text-foreground/80";
const PERSONA_PROSE_HEADING_CLASS_NAME = "mt-5 mb-2 text-sm font-semibold text-foreground first:mt-0";

export function PersonaMarkdown({ text }: { text: string }) {
  return (
    <div className={PERSONA_PROSE_CLASS_NAME} data-testid="persona-prose">
      <Markdown remarkPlugins={[remarkGfm]} components={PERSONA_MARKDOWN_COMPONENTS}>
        {text}
      </Markdown>
    </div>
  );
}

/*
  Read mode: the behavior text as labeled prose — never raw markdown.
*/
export function PersonaDefinitionView({
  persona,
  model,
}: {
  persona: PersonaPayload;
  model: PersonaFormModel;
}) {
  if (!model.isStructured) {
    /*
      Structurally unparseable (hand-authored exotic content): the raw text
      is the only faithful rendering.
    */
    return (
      <div
        className="rounded-md bg-muted/50 p-4"
        tabIndex={0}
        role="region"
        aria-label={`${persona.name} definition`}
      >
        <PersonaMarkdown text={persona.personaMarkdown} />
      </div>
    );
  }
  return (
    <div
      className="space-y-3 rounded-md bg-muted/50 p-4"
      tabIndex={0}
      role="region"
      aria-label={`${persona.name} definition`}
    >
      {model.intro.length > 0 && <PersonaMarkdown text={model.intro} />}
      {model.description !== null && model.description.length > 0 && (
        <PersonaMarkdown text={model.description} />
      )}
      {model.sections.map((section) => (
        <section key={section.heading} className="pt-2">
          <h4 className={PERSONA_PROSE_HEADING_CLASS_NAME}>{section.heading}</h4>
          <PersonaMarkdown text={section.content} />
        </section>
      ))}
      <p className="pt-2 text-xs text-muted-foreground">
        {getEagernessLabel(persona.cooldownSeconds)} reviewer.{" "}
        {formatCheckFrequency(persona.cooldownSeconds)}.
      </p>
    </div>
  );
}

/*
  Eagerness ⟷ cooldown mapping. The user-facing control is an EAGERNESS
  slider (more eager = reviews more often); what persists is still
  `cooldownSeconds` (the Gemini budget guard), so the mapping is INVERSE and
  floors at 20s. Stops run left (most relaxed, 180s) → right (most eager,
  20s). Values that aren't a stop (hand-edited frontmatter) display at the
  nearest stop and are only rewritten when the user actually moves the
  slider — an untouched form stays byte-stable on save.
*/
const EAGERNESS_COOLDOWN_STOPS_SECONDS: readonly number[] = [180, 120, 90, 60, 45, 30, 20];

/*
  Slider position (0 = most relaxed) for a cooldown — nearest stop wins.
*/
function getEagernessPosition(cooldownSeconds: number): number {
  let nearestIndex = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;
  EAGERNESS_COOLDOWN_STOPS_SECONDS.forEach((stopSeconds, index) => {
    const distance = Math.abs(stopSeconds - cooldownSeconds);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestIndex = index;
    }
  });
  return nearestIndex;
}

/*
  Human eagerness word for the read view (mirrors the slider's framing).
*/
function getEagernessLabel(cooldownSeconds: number): string {
  if (cooldownSeconds <= 30) {
    return "Eager";
  }
  if (cooldownSeconds <= 60) {
    return "Balanced";
  }
  return "Relaxed";
}

interface PersonaEditFormProps {
  persona: PersonaPayload;
  initialModel: PersonaFormModel;
  isCustomized: boolean;
  sessionId: string;
  onClose: () => void;
  onSaved: (savedSlug: string) => void;
}

/*
  The structured editor: labeled form fields over the markdown. On save the
  model serializes deterministically back to canonical markdown
  (serializePersonaForm — byte-stable when nothing changed), passes the
  existing validation, and lands via updatePersonaMarkdown, which also syncs
  the row's typed name/color/cooldown fields.
*/
function PersonaEditForm({
  persona,
  initialModel,
  isCustomized,
  sessionId,
  onClose,
  onSaved,
}: PersonaEditFormProps) {
  const updatePersonaMarkdown = useMutation(api.personas.updatePersonaMarkdown);
  const uploadAgentThumbnail = useUploadAgentThumbnail();
  const [model, setModel] = useState<PersonaFormModel>(initialModel);
  const [thumbnailDraft, setThumbnailDraft] = useState<AgentThumbnailDraft>({
    kind: "unchanged",
  });
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const patchModel = (patch: Partial<PersonaFormModel>) => {
    setModel((current) => ({ ...current, ...patch }));
  };

  const serialized = useMemo(() => serializePersonaForm(model), [model]);

  /*
    Effective values: form fields fall back to the row's typed fields when
    the markdown carries no frontmatter value of its own.
  */
  const effectiveName = model.name ?? persona.name;
  const effectiveColor = model.color ?? persona.color;
  const effectiveCooldownSeconds = model.cooldownSeconds ?? persona.cooldownSeconds;

  const fieldIdBase = `persona-form-${persona.slug.replaceAll("/", "-")}`;

  const handleSave = async () => {
    if (effectiveName.trim().length === 0) {
      setErrorMessage("Give the persona a display name.");
      return;
    }
    /*
      Headings alone serialize to non-empty text, so require actual behavior
      prose here — validatePersonaMarkdown can only see the serialized bytes.
    */
    const hasBehaviorText = model.isStructured
      ? model.intro.trim().length > 0 ||
        model.sections.some((section) => section.content.trim().length > 0)
      : model.rawMarkdown.trim().length > 0;
    if (!hasBehaviorText) {
      setErrorMessage("Add behavior text — it's what shapes how this persona reviews.");
      return;
    }
    const validationError = validatePersonaMarkdown(serialized);
    if (validationError !== null) {
      setErrorMessage(validationError);
      return;
    }
    const hasNameChange = effectiveName.trim() !== persona.name;
    const hasColorChange = effectiveColor !== persona.color;
    const hasCooldownChange = effectiveCooldownSeconds !== persona.cooldownSeconds;
    const hasThumbnailChange = thumbnailDraft.kind !== "unchanged";
    if (
      serialized === persona.personaMarkdown &&
      !hasNameChange &&
      !hasColorChange &&
      !hasCooldownChange &&
      !hasThumbnailChange
    ) {
      /*
        Byte-identical round trip and no typed-field changes: nothing to save.
      */
      onClose();
      return;
    }
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const avatar = await resolveThumbnailDraftForSave({
        draft: thumbnailDraft,
        uploadAgentThumbnail,
      });
      const { savedSlug } = await updatePersonaMarkdown({
        slug: persona.slug,
        personaMarkdown: serialized,
        sessionId,
        ...(hasNameChange ? { name: effectiveName.trim() } : {}),
        ...(hasColorChange ? { color: effectiveColor } : {}),
        ...(hasCooldownChange ? { cooldownSeconds: effectiveCooldownSeconds } : {}),
        ...(avatar !== undefined ? { avatar } : {}),
      });
      /*
        Copy-on-edit: a built-in's save lands on the session copy — move the
        enablement with it so the next persona run uses the new definition.
      */
      if (savedSlug !== persona.slug) {
        replaceEnabledPersonaSlug({ fromSlug: persona.slug, toSlug: savedSlug });
      }
      onSaved(savedSlug);
      onClose();
    } catch (error: unknown) {
      console.error("[personas] persona save failed:", error);
      setErrorMessage("Could not save this persona. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="mt-2 space-y-2.5 rounded-md border bg-muted/30 p-2.5">
      <AgentThumbnailField
        name={effectiveName}
        color={effectiveColor}
        savedAvatar={persona.avatar}
        draft={thumbnailDraft}
        onDraftChange={setThumbnailDraft}
        isInitialOffered={persona.isUserCreated === true}
        testIdSuffix={persona.slug}
      />
      {model.isStructured ? (
        <StructuredPersonaFields
          model={model}
          patchModel={patchModel}
          effectiveName={effectiveName}
          effectiveColor={effectiveColor}
          effectiveCooldownSeconds={effectiveCooldownSeconds}
          testIdSuffix={persona.slug}
        />
      ) : (
        <div className="space-y-1">
          <Label htmlFor={`${fieldIdBase}-raw`} className="text-xs">
            Advanced
          </Label>
          <p className="text-xs text-muted-foreground">
            This definition has a custom format the form can&apos;t display — edit it directly.
          </p>
          <Textarea
            id={`${fieldIdBase}-raw`}
            value={model.rawMarkdown}
            onChange={(event) => patchModel({ rawMarkdown: event.target.value })}
            rows={10}
            spellCheck={false}
            className="max-h-64 min-h-40 font-mono text-xs leading-relaxed md:text-xs"
            data-testid={`persona-form-raw-${persona.slug}`}
          />
        </div>
      )}
      <p
        className={cn(
          "text-right text-xs tabular-nums",
          serialized.length > MAX_PERSONA_MARKDOWN_LENGTH
            ? "text-destructive"
            : "text-muted-foreground",
        )}
      >
        {serialized.length.toLocaleString()} / {MAX_PERSONA_MARKDOWN_LENGTH.toLocaleString()}
      </p>
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          size="xs"
          disabled={isSaving}
          onClick={() => void handleSave()}
          data-testid={`persona-editor-save-${persona.slug}`}
        >
          {isSaving ? "Saving…" : isCustomized ? "Save" : "Save as copy"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={isSaving}
          onClick={onClose}
          data-testid={`persona-editor-cancel-${persona.slug}`}
        >
          Cancel
        </Button>
      </div>
      {errorMessage !== null && (
        <p
          className="type-caption text-destructive"
          data-testid={`persona-editor-error-${persona.slug}`}
        >
          {errorMessage}
        </p>
      )}
      {!isCustomized && (
        <p className="text-xs text-muted-foreground">
          Built-in agents stay pristine — saving creates your own copy that replaces it here.
        </p>
      )}
    </div>
  );
}

/*
  Placeholder guidance for the create form's blank fields — teaches the
  format's spirit (concrete watch items, concrete response style) without
  pre-filling text the user would have to delete.
*/
const PERSONA_SECTION_PLACEHOLDERS: Record<string, string> = {
  "What you watch for":
    "The concrete, spottable problems this agent scans the email for — e.g. meaningful images missing alt text; link text that just says 'click here'; text too low-contrast to read.",
  "How you respond":
    "How findings are worded — e.g. quote the exact content it's about, say why it matters and offer a concrete fix the user could paste in. At most two findings per pass.",
};

const PERSONA_INTRO_PLACEHOLDER =
  "Who is this agent and what is its single job? e.g. \"You are the Accessibility Checker. Your single job is making sure every subscriber can read and use this email.\"";

interface StructuredPersonaFieldsProps {
  model: PersonaFormModel;
  patchModel: (patch: Partial<PersonaFormModel>) => void;
  effectiveName: string;
  effectiveColor: string;
  effectiveCooldownSeconds: number;
  /*
    Persona slug for edits, "new" for the create form (field ids + testids).
  */
  testIdSuffix: string;
}

/*
  The structured form's field set — shared verbatim between editing an
  existing persona and creating one from scratch (the owner's "same form,
  blank" shape). Purely controlled; save semantics live in the caller.
*/
function StructuredPersonaFields({
  model,
  patchModel,
  effectiveName,
  effectiveColor,
  effectiveCooldownSeconds,
  testIdSuffix,
}: StructuredPersonaFieldsProps) {
  const fieldIdBase = `persona-form-${testIdSuffix.replaceAll("/", "-")}`;
  const swatchColors = PERSONA_COLOR_PALETTE.includes(effectiveColor)
    ? PERSONA_COLOR_PALETTE
    : [effectiveColor, ...PERSONA_COLOR_PALETTE];

  return (
    <>
      <div className="grid grid-cols-2 gap-2.5">
        <div className="space-y-1">
          <Label htmlFor={`${fieldIdBase}-name`} className="text-xs">
            Name
          </Label>
          <Input
            id={`${fieldIdBase}-name`}
            value={effectiveName}
            placeholder="Accessibility Checker"
            onChange={(event) => patchModel({ name: event.target.value })}
            className="h-8 text-xs md:text-xs"
            data-testid={`persona-form-name-${testIdSuffix}`}
          />
        </div>
        <div className="space-y-1">
          <Label id={`${fieldIdBase}-eagerness-label`} className="text-xs">
            Eagerness
          </Label>
          <div className="flex h-8 items-center gap-2">
            <span className="text-xs text-muted-foreground select-none">Relaxed</span>
            <Slider
              value={getEagernessPosition(effectiveCooldownSeconds)}
              onValueChange={(position) =>
                patchModel({
                  cooldownSeconds:
                    EAGERNESS_COOLDOWN_STOPS_SECONDS[position as number] ??
                    effectiveCooldownSeconds,
                })
              }
              min={0}
              max={EAGERNESS_COOLDOWN_STOPS_SECONDS.length - 1}
              step={1}
              aria-labelledby={`${fieldIdBase}-eagerness-label`}
              data-testid={`persona-form-eagerness-${testIdSuffix}`}
            />
            <span className="text-xs text-muted-foreground select-none">Eager</span>
          </div>
          <p className="text-xs text-muted-foreground">
            {formatCheckFrequency(effectiveCooldownSeconds)}
          </p>
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${fieldIdBase}-description`} className="text-xs">
          Description
        </Label>
        <Input
          id={`${fieldIdBase}-description`}
          value={model.description ?? ""}
          placeholder="One line shown in this list"
          onChange={(event) =>
            patchModel({
              description: event.target.value.length > 0 ? event.target.value : null,
            })
          }
          className="h-8 text-xs md:text-xs"
          data-testid={`persona-form-description-${testIdSuffix}`}
        />
      </div>
      <div className="space-y-1">
        <Label className="text-xs">Color</Label>
        <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Accent color">
          {swatchColors.map((swatchColor) => (
            <button
              key={swatchColor}
              type="button"
              role="radio"
              aria-checked={swatchColor === effectiveColor}
              aria-label={`Color ${swatchColor}`}
              onClick={() => patchModel({ color: swatchColor })}
              className={cn(
                "size-5 cursor-pointer rounded-full transition-shadow",
                swatchColor === effectiveColor &&
                  "ring-2 ring-ring ring-offset-2 ring-offset-background",
              )}
              style={{ backgroundColor: swatchColor }}
              data-testid={`persona-form-color-${testIdSuffix}-${swatchColor.slice(1)}`}
            />
          ))}
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${fieldIdBase}-intro`} className="text-xs">
          Behavior guidelines
        </Label>
        <Textarea
          id={`${fieldIdBase}-intro`}
          value={model.intro}
          placeholder={PERSONA_INTRO_PLACEHOLDER}
          onChange={(event) => patchModel({ intro: event.target.value })}
          rows={3}
          spellCheck={false}
          className="min-h-16 text-xs leading-relaxed md:text-xs"
          data-testid={`persona-form-intro-${testIdSuffix}`}
        />
      </div>
      {model.sections.map((section, sectionIndex) => (
        <div key={section.heading} className="space-y-1">
          <Label htmlFor={`${fieldIdBase}-section-${sectionIndex}`} className="text-xs">
            {section.heading}
          </Label>
          <Textarea
            id={`${fieldIdBase}-section-${sectionIndex}`}
            value={section.content}
            placeholder={PERSONA_SECTION_PLACEHOLDERS[section.heading]}
            onChange={(event) => {
              const nextSections = model.sections.map((existing, index) =>
                index === sectionIndex
                  ? { ...existing, content: event.target.value }
                  : existing,
              );
              patchModel({ sections: nextSections });
            }}
            rows={5}
            spellCheck={false}
            className="min-h-24 text-xs leading-relaxed md:text-xs"
            data-testid={`persona-form-section-${testIdSuffix}-${sectionIndex}`}
          />
        </div>
      ))}
      {model.unmappedFrontmatterLines.length > 0 && (
        <div className="space-y-1">
          <Label htmlFor={`${fieldIdBase}-advanced`} className="text-xs">
            Advanced (unmapped settings)
          </Label>
          <Textarea
            id={`${fieldIdBase}-advanced`}
            value={model.unmappedFrontmatterLines.join("\n")}
            onChange={(event) =>
              patchModel({
                unmappedFrontmatterLines: event.target.value
                  .split("\n")
                  .filter((line) => line.trim().length > 0),
              })
            }
            rows={2}
            spellCheck={false}
            className="min-h-12 font-mono text-xs leading-relaxed md:text-xs"
            data-testid={`persona-form-advanced-${testIdSuffix}`}
          />
        </div>
      )}
    </>
  );
}

/*
  Defaults for a persona created from scratch.
*/
const CREATED_PERSONA_DEFAULT_COLOR = "#c026d3"; /* fuchsia — no built-in uses it */
const CREATED_PERSONA_DEFAULT_COOLDOWN_SECONDS = 60; /* "Balanced" on the slider */

/*
  The blank form model behind "Create agent": the built-ins' own structure
  (intro + "What you watch for" / "How you respond"), empty, so placeholders
  teach the format and the serialized markdown matches the seeded shape.
*/
function buildBlankPersonaFormModel(): PersonaFormModel {
  return {
    name: "",
    color: CREATED_PERSONA_DEFAULT_COLOR,
    cooldownSeconds: CREATED_PERSONA_DEFAULT_COOLDOWN_SECONDS,
    description: null,
    intro: "",
    sections: [
      { heading: "What you watch for", content: "" },
      { heading: "How you respond", content: "" },
    ],
    unmappedFrontmatterLines: [],
    hasFrontmatter: true,
    isStructured: true,
    rawMarkdown: "",
  };
}

interface PersonaCreateFormProps {
  sessionId: string;
  onClose: () => void;
}

/*
  Create-from-scratch: the same structured form, blank. Creating inserts a
  session-owned advisory row via personas.createPersona (server generates the
  `user/<sessionId>/<slugified-name>` slug, collision-suffixed) and enables
  it for this browser immediately, so it joins the facepile and the runner's
  next pass without any further clicks.
*/
function PersonaCreateForm({ sessionId, onClose }: PersonaCreateFormProps) {
  const createPersona = useMutation(api.personas.createPersona);
  const uploadAgentThumbnail = useUploadAgentThumbnail();
  const [model, setModel] = useState<PersonaFormModel>(buildBlankPersonaFormModel);
  const [thumbnailDraft, setThumbnailDraft] = useState<AgentThumbnailDraft>({
    kind: "unchanged",
  });
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const patchModel = (patch: Partial<PersonaFormModel>) => {
    setModel((current) => ({ ...current, ...patch }));
  };

  const effectiveName = model.name ?? "";
  const effectiveColor = model.color ?? CREATED_PERSONA_DEFAULT_COLOR;
  const effectiveCooldownSeconds =
    model.cooldownSeconds ?? CREATED_PERSONA_DEFAULT_COOLDOWN_SECONDS;

  const serialized = useMemo(
    () => serializePersonaForm({ ...model, name: effectiveName.trim() }),
    [model, effectiveName],
  );

  const handleCreate = async () => {
    if (effectiveName.trim().length === 0) {
      setErrorMessage("Give the agent a display name.");
      return;
    }
    const hasBehaviorText =
      model.intro.trim().length > 0 ||
      model.sections.some((section) => section.content.trim().length > 0);
    if (!hasBehaviorText) {
      setErrorMessage("Add behavior text — it's what shapes how this agent reviews.");
      return;
    }
    const validationError = validatePersonaMarkdown(serialized);
    if (validationError !== null) {
      setErrorMessage(validationError);
      return;
    }
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const avatar = await resolveThumbnailDraftForSave({
        draft: thumbnailDraft,
        uploadAgentThumbnail,
      });
      const { slug } = await createPersona({
        sessionId,
        name: effectiveName.trim(),
        color: effectiveColor,
        cooldownSeconds: effectiveCooldownSeconds,
        personaMarkdown: serialized,
        ...(avatar !== undefined && avatar !== null ? { avatar } : {}),
      });
      /*
        New agents start enabled for this browser — they join the open
        document's facepile and review passes right away.
      */
      setPersonaEnabled({ slug, isEnabled: true });
      onClose();
    } catch (error: unknown) {
      console.error("[personas] persona create failed:", error);
      setErrorMessage("Could not create this agent. Please try again.");
      setIsSaving(false);
    }
  };

  return (
    <div
      className="space-y-2.5 rounded-lg border bg-muted/30 px-3 py-2.5"
      data-testid="persona-create-form"
    >
      <p className="text-xs font-medium">New agent</p>
      <AgentThumbnailField
        name={effectiveName}
        color={effectiveColor}
        savedAvatar={undefined}
        draft={thumbnailDraft}
        onDraftChange={setThumbnailDraft}
        isInitialOffered
        testIdSuffix="new"
      />
      <StructuredPersonaFields
        model={model}
        patchModel={patchModel}
        effectiveName={effectiveName}
        effectiveColor={effectiveColor}
        effectiveCooldownSeconds={effectiveCooldownSeconds}
        testIdSuffix="new"
      />
      <p
        className={cn(
          "text-right text-xs tabular-nums",
          serialized.length > MAX_PERSONA_MARKDOWN_LENGTH
            ? "text-destructive"
            : "text-muted-foreground",
        )}
      >
        {serialized.length.toLocaleString()} / {MAX_PERSONA_MARKDOWN_LENGTH.toLocaleString()}
      </p>
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          size="xs"
          disabled={isSaving}
          onClick={() => void handleCreate()}
          data-testid="persona-create-save"
        >
          {isSaving ? "Creating…" : "Create agent"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={isSaving}
          onClick={onClose}
          data-testid="persona-create-cancel"
        >
          Cancel
        </Button>
      </div>
      {errorMessage !== null && (
        <p className="type-caption text-destructive" data-testid="persona-create-error">
          {errorMessage}
        </p>
      )}
    </div>
  );
}

/*
  A small switch (no shadcn switch in this repo — a minimal, accessible one).
*/
export function PersonaToggle({
  slug,
  name,
  isEnabled,
}: {
  slug: string;
  name: string;
  isEnabled: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isEnabled}
      aria-label={`${isEnabled ? "Disable" : "Enable"} ${name}`}
      onClick={() => setPersonaEnabled({ slug, isEnabled: !isEnabled })}
      className={cn(
        "relative mt-0.5 h-5 w-9 shrink-0 cursor-pointer rounded-full transition-colors",
        isEnabled ? "bg-primary" : "bg-muted-foreground/25",
      )}
      data-testid={`persona-toggle-${slug}`}
    >
      <span
        className={cn(
          "absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform",
          isEnabled && "translate-x-4",
        )}
        aria-hidden
      />
    </button>
  );
}

/*
  Turn the thumbnail draft into the mutation's `avatar` argument: undefined
  leaves the saved thumbnail alone, null clears it, and a cropped image is
  uploaded first so only a saved form ever writes a file.
*/
async function resolveThumbnailDraftForSave({
  draft,
  uploadAgentThumbnail,
}: {
  draft: AgentThumbnailDraft;
  uploadAgentThumbnail: (blob: Blob) => Promise<Id<"_storage">>;
}): Promise<
  | { kind: "icon"; name: string }
  | { kind: "image"; storageId: Id<"_storage"> }
  | null
  | undefined
> {
  if (draft.kind === "unchanged") {
    return undefined;
  }
  if (draft.kind === "initial") {
    return null;
  }
  if (draft.kind === "icon") {
    return { kind: "icon", name: draft.name };
  }
  const storageId = await uploadAgentThumbnail(draft.blob);
  return { kind: "image", storageId };
}
