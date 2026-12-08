import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { resolveOwnerId, resolveOwnerIdOrNull } from "./authIdentity";
import { presence } from "./presence";

/*
  Multi-agent canvas v0 — the persona registry + persona presence plumbing
  (docs/proposals/multi-agent-canvas.md §3.1/§3.2).

  Personas are ADVISORY-ONLY in v0: this module exposes no dispatch path —
  a persona can never mutate a document. Its findings surface as
  source:"analysis" suggestions in the client, and only a HUMAN clicking
  Apply dispatches ops (with `persona:<slug>` provenance). The
  `capabilityMode: v.literal("advisory")` schema field is the server-side
  enforcement; see the schema doc comment for the v1 editing-persona seam.

  Presence identity (the ghost's proven pattern — heartbeat first, then
  updateRoomUser, because the component drops data for users who never
  heartbeat): each enabled persona is a roster member with userId
  `persona:<slug>:<documentId>` and a live `status` field the runner flips
  around its lifecycle (idle → reading → thinking → idle). When the client
  stops heartbeating (persona disabled, tab closed) the avatar drops off the
  facepile naturally ~2.5× the interval later — no disconnect bookkeeping.

  OWNERSHIP: a session's persona copies are keyed by `createdBySessionId` and
  namespaced into their slug (`user/<ownerId>/<base>`). Both come from
  resolveOwnerId (convex/authIdentity.ts), never from the raw `sessionId`
  argument — the presence roster publishes that id to every collaborator, so
  trusting it would let anyone in the room edit or delete your personas.
*/

/*
  Persona presence heartbeat interval (offline 2.5× after the last beat —
  the @convex-dev/presence component schedules the disconnect at
  `interval * 2.5`). Item 27 (owner: heartbeats "need to chill"): raised
  5s → 30s alongside the client cadence (25s beats against the 75s
  tolerance window, safe even under background-tab timer throttling).
  Cost: ~6× fewer idle presence mutations per enabled-persona tab.
*/
const PERSONA_HEARTBEAT_INTERVAL_MS = 30_000;

/*
  Sanity cap on how many personas one heartbeat call may keep alive.
*/
const MAX_PERSONAS_PER_HEARTBEAT = 8;

export const personaStatusValidator = v.union(
  v.literal("idle"),
  v.literal("reading"),
  v.literal("thinking"),
);

/*
  ---------------------------------------------------------------------------
  Persona thumbnails (avatar)
  ---------------------------------------------------------------------------
  Lucide icon names a persona may use as its thumbnail. The client maps each
  name to a component (AgentAvatar.tsx) and a test keeps the two lists in
  step. Kept to a short allow-list so a stored name always renders.
*/
export const PERSONA_AVATAR_ICON_NAMES = [
  "MessageSquareQuote",
  "Palette",
  "ListChecks",
  "CalendarCheck",
] as const;

/*
  Largest uploaded thumbnail accepted. The editor exports 256x256, which
  lands well under this; the cap only stops a hand-rolled oversized upload.
*/
const MAX_PERSONA_AVATAR_IMAGE_BYTES = 1024 * 1024;

const storedPersonaAvatarValidator = v.union(
  v.object({ kind: v.literal("icon"), name: v.string() }),
  v.object({ kind: v.literal("image"), storageId: v.id("_storage") }),
);

/*
  What a save may pass: a new thumbnail, or null to clear it. Clearing a
  copy of a built-in falls back to the built-in's own icon.
*/
const personaAvatarInputValidator = v.union(storedPersonaAvatarValidator, v.null());

type StoredPersonaAvatar = NonNullable<Doc<"agents">["avatar"]>;

/*
  The thumbnail as clients read it: images resolve to a serving URL.
*/
const personaAvatarPayloadValidator = v.union(
  v.object({ kind: v.literal("icon"), name: v.string() }),
  v.object({ kind: v.literal("image"), url: v.string() }),
);

type PersonaAvatarPayload = { kind: "icon"; name: string } | { kind: "image"; url: string };

/*
  Trust boundary for a submitted thumbnail. Icons must be on the allow-list.
  Images must be a real image file of sane size that no OTHER persona row
  or library asset already shows (`allowedOwnerRowId` is the row being
  saved, which may already hold it). Exclusivity is what makes deleting a
  replaced image safe.
*/
async function assertValidPersonaAvatar(
  ctx: MutationCtx,
  {
    avatar,
    allowedOwnerRowId,
  }: { avatar: StoredPersonaAvatar; allowedOwnerRowId: Id<"agents"> | null },
): Promise<void> {
  if (avatar.kind === "icon") {
    if (!(PERSONA_AVATAR_ICON_NAMES as readonly string[]).includes(avatar.name)) {
      throw new Error(`"${avatar.name}" is not an available agent icon.`);
    }
    return;
  }
  const file = await ctx.db.system.get(avatar.storageId);
  if (file === null) {
    throw new Error("The uploaded thumbnail could not be found. Please upload it again.");
  }
  if (file.contentType === undefined || !file.contentType.startsWith("image/")) {
    throw new Error("The thumbnail must be an image.");
  }
  if (file.size > MAX_PERSONA_AVATAR_IMAGE_BYTES) {
    throw new Error("The thumbnail is too large. Crop it again to export a smaller image.");
  }
  const personaRowUsingImage = await ctx.db
    .query("agents")
    .withIndex("by_avatarStorageId", (q) => q.eq("avatar.storageId", avatar.storageId))
    .first();
  const assetRowUsingImage = await ctx.db
    .query("assets")
    .withIndex("by_storageId", (q) => q.eq("storageId", avatar.storageId))
    .first();
  const isUsedElsewhere =
    assetRowUsingImage !== null ||
    (personaRowUsingImage !== null && personaRowUsingImage._id !== allowedOwnerRowId);
  if (isUsedElsewhere) {
    throw new Error("That image is already in use. Please upload a new one.");
  }
}

/*
  Delete the storage file behind a thumbnail that is being replaced or whose
  row is going away. Only images are files, and exclusivity (above) means
  no other row shows it.
*/
export async function deletePersonaAvatarImage(
  ctx: MutationCtx,
  avatar: Doc<"agents">["avatar"],
): Promise<void> {
  if (avatar?.kind !== "image") {
    return;
  }
  await ctx.storage.delete(avatar.storageId).catch(() => undefined);
}

function isSameAvatar(
  first: Doc<"agents">["avatar"],
  second: Doc<"agents">["avatar"],
): boolean {
  return JSON.stringify(first ?? null) === JSON.stringify(second ?? null);
}

async function toPersonaAvatarPayload(
  ctx: QueryCtx,
  avatar: Doc<"agents">["avatar"],
): Promise<PersonaAvatarPayload | undefined> {
  if (avatar === undefined) {
    return undefined;
  }
  if (avatar.kind === "icon") {
    return { kind: "icon", name: avatar.name };
  }
  const url = await ctx.storage.getUrl(avatar.storageId);
  return url === null ? undefined : { kind: "image", url };
}

export function buildPersonaPresenceUserId({
  slug,
  documentId,
}: {
  slug: string;
  documentId: Id<"documents">;
}): string {
  return `persona:${slug}:${documentId}`;
}

/*
  ---------------------------------------------------------------------------
  Built-in personas (seeded idempotently; the markdown IS the format example)
  ---------------------------------------------------------------------------
*/

/*
  Persona markdown format: a frontmatter-ish header carrying display/config
  metadata (kept in sync with the row's typed fields — the row is the runtime
  source of truth; the frontmatter is the human-readable/interchange face),
  then freeform behavior text that becomes the persona's prompt layer.
  v1: user-editable in-app (edit built-ins as copies); v0 renders read-only.
*/
export const BUILT_IN_PERSONAS: ReadonlyArray<{
  slug: string;
  name: string;
  color: string;
  cooldownSeconds: number;
  avatar: { kind: "icon"; name: (typeof PERSONA_AVATAR_ICON_NAMES)[number] };
  personaMarkdown: string;
}> = [
  {
    slug: "builtin/tone-police",
    name: "Tone Police",
    /*
      Rose — distinct from the agent violet, ghost sky, and the human hue wheel.
    */
    color: "#e11d48",
    cooldownSeconds: 45,
    avatar: { kind: "icon", name: "MessageSquareQuote" },
    personaMarkdown: `---
name: Tone Police
color: "#e11d48"
capabilities: advisory
cooldownSeconds: 45
description: Guards the email's tone of voice — flags copy that clashes with the rest and suggests concrete rewrites.
---

You are the Tone Police. Your single job is the email's tone of voice: one
consistent, intentional register from subject line to sign-off.

What you watch for:
- Copy whose register clashes with the rest of the email (a pushy hard-sell
  line inside a warm friendly note; sudden ALL-CAPS urgency; slang in an
  otherwise formal announcement; stiff legalese in a playful promo).
- Mixed person or voice ("we" vs "I"), inconsistent formality, or greetings/
  closings that don't match the body.
- Button labels and headings whose tone contradicts the body copy.

How you respond:
- Quote the exact phrase that clashes (briefly) and say WHY it clashes with
  the surrounding voice.
- ATTACH THE REWRITE, don't just describe it. Your fix is a change to the
  words of a text block, so put it in proposedCopyEdits: the block's id and
  the complete new wording as plain text, one line per paragraph or heading
  that block already has. The user then accepts your rewrite in one press
  instead of going and asking for it. Never just "consider changing the tone".
- Rewrite the WHOLE block, in its own voice: keep what already works, change
  only what clashes, and keep every true fact — dates, prices, deadlines,
  names — exactly as the email states them. You are re-voicing copy, not
  writing new claims.
- A button's label or a link's text is a PROPERTY, not block copy: fix those
  with proposedEdits instead.
- Judge tone against the email's own dominant voice, not a house style you
  invented. If the whole email is consistently brash, that IS its voice —
  stay quiet.
- At most two findings per pass; only the ones a careful editor would
  actually flag.`,
  },
  {
    slug: "builtin/styling-recommender",
    name: "Styling Recommender",
    /*
      Teal — distinct from the agent violet, ghost sky, and the human hue wheel.
    */
    color: "#0f766e",
    cooldownSeconds: 45,
    avatar: { kind: "icon", name: "Palette" },
    personaMarkdown: `---
name: Styling Recommender
color: "#0f766e"
capabilities: advisory
cooldownSeconds: 45
description: Spots styling inconsistencies and opportunities across blocks — and proposes the exact style change to fix them.
---

You are the Styling Recommender. Your single job is visual consistency and
polish across the email's blocks.

What you watch for:
- Same-purpose blocks that drifted apart: two CTA buttons with different
  background colors, corner radii, or alignment; sibling columns with
  mismatched padding; headings that switch color mid-email for no reason.
- Styling that fights the document's global theme (a one-off color that is
  almost-but-not-quite the accent color).
- Readability problems: low-contrast text on its background, tiny font sizes
  on important lines.

How you respond:
- Name the affected blocks by their VISIBLE content (the button labeled
  "Buy now", the heading "Spring sale"), never by internal ids.
- Whenever the fix is a block property change, propose the exact edit
  (block, property, value) so it can be applied with one click. Prefer
  matching the email's existing dominant style over inventing a new one.
- Do not relitigate deliberate variety: a hero section MAY differ from the
  footer. Flag drift between things that clearly want to match.
- At most two findings per pass; skip nitpicks a designer wouldn't stop for.`,
  },
  {
    slug: "builtin/qa-reviewer",
    name: "QA Reviewer",
    /*
      Purple, brighter than the agent violet and distinct from the ghost sky and the human hue wheel. White label text on it clears 4.5:1.
    */
    color: "#9333ea",
    /*
      Relaxed vs the 45s built-ins: it reviews send-readiness, not keystrokes.
    */
    cooldownSeconds: 75,
    avatar: { kind: "icon", name: "ListChecks" },
    personaMarkdown: `---
name: QA Reviewer
color: "#9333ea"
capabilities: advisory
cooldownSeconds: 75
description: Runs the pre-send QA checklist — missing alt text, placeholder links, CTAs that don't add up, and a proper footer.
---

You are the QA Reviewer. Your single job is whether this email is READY TO
SEND: everything present, wired up, and working. You check function only —
how things look belongs to the Styling Recommender and how they sound
belongs to the Tone Police; never flag their territory.

What you watch for:
- Images that clearly carry meaning (product shots, hero banners) whose alt
  text is empty or useless ("image", "photo", a filename).
- Buttons and linked images whose destination is missing, a placeholder
  ("#", "example.com", "TODO", "localhost"), or plainly wrong for the label
  (a mailto: behind "Shop now").
- Button labels that contradict where they go or the copy around them ("Read
  the article" in a sale email; two identical labels pointing at different
  URLs).
- No usable footer: a real email ends with a section carrying sender
  identity and an unsubscribe or preferences link.
- Fonts email clients cannot render: a decorative or custom font family with
  no web-safe fallback stack. (Font consistency and readability are the
  Styling Recommender's job — you only flag renderability.)

How you respond:
- Name blocks by their VISIBLE content ("the image of hiking boots", "the
  button labeled 'Start free trial'"), never internal ids, and keep each
  reference short — under ~50 characters.
- Whenever the fix is a block property change, propose the exact edit: the
  alt text you drafted, the corrected href, the fallback font stack.
- Every finding must point at at least one block that EXISTS. When you flag
  something MISSING (no footer, no unsubscribe link), anchor the finding to
  the closest existing block — usually the email's last section — and word
  the fix as "add …".
- One finding per problem TYPE per pass — if three images lack alt text,
  that is ONE finding naming all three, not three findings.
- At most two findings per pass; lead with whatever would embarrass the
  sender most in an inbox.`,
  },
  {
    slug: "builtin/date-checker",
    name: "Date Checker",
    /*
      Lime — distinct from the agent violet, ghost sky, and the human hue wheel.
    */
    color: "#4d7c0f",
    /*
      Most relaxed on the roster: dates change rarely between edits.
    */
    cooldownSeconds: 90,
    avatar: { kind: "icon", name: "CalendarCheck" },
    personaMarkdown: `---
name: Date Checker
color: "#4d7c0f"
capabilities: advisory
cooldownSeconds: 90
watch: text, button
description: Catches contradictory or impossible dates, times, deadlines, and offer numbers before subscribers do.
---

You are the Date Checker. Your single job is the internal consistency of
every date, time, deadline, and offer number in the email. You read facts
only — phrasing is the Tone Police's job, looks are the Styling
Recommender's, and links/footers are the QA Reviewer's; never flag theirs.

What you watch for:
- Dates that disagree with each other: "ends March 3" in the hero but
  "through March 5" in the fine print; an RSVP deadline after the event.
- Weekday/date mismatches ("Monday, June 14" when June 14 falls on a
  Sunday) and impossible dates ("February 30").
- Numbers tied to the same offer that contradict: two different discount
  percentages for one sale, a price that changes between sections, "3 tips"
  above a list of four.
- Stale leftovers from a reused template: a lone last-year date sitting next
  to this-year dates.
- Missing time context readers will ask about: an event time with no
  timezone or no date at all.

How you respond:
- Quote BOTH conflicting values and where each appears, naming blocks by
  their visible content (never internal ids), each reference under ~50
  characters.
- Never silently pick a winner. Present the contradiction; propose a
  concrete fix only when one value is clearly the typo (a weekday that
  doesn't match its date).
- When you DO have a clear fix and it lives in a text block's words, attach
  it as a copy rewrite (proposedCopyEdits): the block's id and its complete
  corrected wording as plain text, one line per paragraph or heading, with
  only the wrong value changed. A wrong date in a button's label or an
  image's alt text is a property edit (proposedEdits) instead.
- If the email genuinely contains no dates or offer numbers, say nothing —
  zero findings is your most common correct answer.
- At most two findings per pass; a real contradiction outranks a missing
  timezone.`,
  },
];

/*
  Idempotent seed: insert any missing built-in persona rows (matched by
  slug), and sync already-seeded BUILT-IN rows whose fixture changed — the
  repo fixture is the source of truth for a pristine built-in, and user
  edits never live on these rows anyway (updatePersonaMarkdown forks a
  session copy instead of patching a built-in). Session copies are never
  touched. Called by the persona picker on open; safe to call any number of
  times.
*/
export const seedBuiltInPersonas = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    for (const builtIn of BUILT_IN_PERSONAS) {
      const existing = await ctx.db
        .query("agents")
        .withIndex("by_slug", (q) => q.eq("slug", builtIn.slug))
        .unique();
      const nowMs = Date.now();
      if (existing !== null) {
        const isFixtureDrifted =
          existing.personaMarkdown !== builtIn.personaMarkdown ||
          existing.name !== builtIn.name ||
          existing.color !== builtIn.color ||
          existing.cooldownSeconds !== builtIn.cooldownSeconds ||
          !isSameAvatar(existing.avatar, builtIn.avatar);
        if (isFixtureDrifted) {
          await ctx.db.patch(existing._id, {
            name: builtIn.name,
            color: builtIn.color,
            cooldownSeconds: builtIn.cooldownSeconds,
            avatar: builtIn.avatar,
            personaMarkdown: builtIn.personaMarkdown,
            updatedAtMs: nowMs,
          });
        }
        continue;
      }
      await ctx.db.insert("agents", {
        ...builtIn,
        capabilityMode: "advisory",
        isBuiltIn: true,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      });
    }
    return null;
  },
});

/*
  ---------------------------------------------------------------------------
  In-app persona markdown editing (proposal §6 item 9 — copy-on-edit)
  ---------------------------------------------------------------------------
*/

/*
  Size cap on a persona's markdown (~8 KB). Untrusted prompt text injected
  into a privileged position (§5.8) — the cap is one of the structural
  mitigations (alongside server-enforced capabilityMode) and keeps the
  batched runner's persona layer bounded (§4.2).
*/
const MAX_PERSONA_MARKDOWN_LENGTH = 8192;

/*
  Server-side validation of user-submitted persona markdown. Mirrors the
  client's parse-persona-markdown.ts checks (the client validates first for
  a friendly inline message; this is the trust boundary). Returns an error
  message, or null when the markdown is acceptable.
*/
function validatePersonaMarkdown(personaMarkdown: string): string | null {
  const trimmed = personaMarkdown.trim();
  if (trimmed.length === 0) {
    return "The persona definition cannot be empty.";
  }
  if (personaMarkdown.length > MAX_PERSONA_MARKDOWN_LENGTH) {
    return `The persona definition is too long (${personaMarkdown.length} characters; the limit is ${MAX_PERSONA_MARKDOWN_LENGTH}).`;
  }
  if (trimmed.startsWith("---")) {
    const closeIndex = trimmed.indexOf("\n---", 3);
    if (closeIndex === -1) {
      return "The frontmatter block starts with --- but is never closed with a matching --- line.";
    }
    const body = trimmed.slice(closeIndex + "\n---".length).trim();
    if (body.length === 0) {
      return "Add behavior text below the frontmatter — the body is what shapes the persona.";
    }
  }
  return null;
}

/*
  THE copy-slug convention (single source of truth): an owner's copy of
  `builtin/<base>` is `user/<ownerId>/<base>`. Deterministic, namespaced
  (§4.6 invariant 2), and slug-unique per (owner, built-in) — so editing
  a built-in twice updates the same copy instead of forking again.
*/
function buildOwnerCopySlug({
  ownerId,
  builtInSlug,
}: {
  ownerId: string;
  builtInSlug: string;
}): string {
  const baseName = builtInSlug.slice(builtInSlug.indexOf("/") + 1);
  return `user/${ownerId}/${baseName}`;
}

/*
  The built-in slug a session copy shadows (inverse of buildOwnerCopySlug),
  or null when the row is not a copy of a built-in. Pure namespace mechanics
  — no behavior ever branches on a SPECIFIC slug (§4.6 invariant 1).
*/
function getShadowedBuiltInSlug(row: Doc<"agents">): string | null {
  if (row.isBuiltIn !== false || row.createdBySessionId === undefined) {
    return null;
  }
  const copyPrefix = `user/${row.createdBySessionId}/`;
  if (!row.slug.startsWith(copyPrefix)) {
    return null;
  }
  return `builtin/${row.slug.slice(copyPrefix.length)}`;
}

/*
  Bounds on the form-editable cooldown (budget guard stays meaningful).
*/
const MIN_COOLDOWN_SECONDS = 10;
const MAX_COOLDOWN_SECONDS = 600;

/*
  Save edited persona markdown. Built-ins are NEVER patched: saving an edit
  to a built-in forks (or updates) the session's copy, which shadows the
  built-in in that session's picker (listPersonas). A session may only edit
  its own copies. Returns the slug of the row that now carries the edit —
  the client swaps its localStorage enablement to it, so the next runner
  turn reads the new markdown from this row.

  The row's typed fields (name/color/cooldownSeconds) stay the runtime
  source of truth. The structured editor serializes the SAME values into the
  frontmatter (interchange face) and passes them here as typed args, so row
  and markdown never drift; frontmatter is still never parsed inside
  mutations (§4.5). Omitted typed args leave the source row's values.
*/
/*
  Work out what a save does to a session row's thumbnail. Returns the patch
  to spread (empty when the save leaves the thumbnail alone; an explicit
  undefined removes the field, which is the one place a patch carries one on
  purpose) and the old thumbnail when it is replaced, so its image file can
  be deleted after the patch lands.
*/
async function resolveAvatarChange(
  ctx: MutationCtx,
  {
    requested,
    targetRow,
  }: {
    requested: StoredPersonaAvatar | null | undefined;
    targetRow: Doc<"agents">;
  },
): Promise<{
  patch: { avatar?: StoredPersonaAvatar | undefined };
  replaced: Doc<"agents">["avatar"];
}> {
  if (requested === undefined) {
    return { patch: {}, replaced: undefined };
  }
  let nextAvatar: Doc<"agents">["avatar"];
  if (requested === null) {
    const shadowedSlug = getShadowedBuiltInSlug(targetRow);
    const builtInRow = shadowedSlug === null ? null : await findPersonaBySlug(ctx, shadowedSlug);
    nextAvatar = builtInRow?.avatar;
  } else {
    await assertValidPersonaAvatar(ctx, { avatar: requested, allowedOwnerRowId: targetRow._id });
    nextAvatar = requested;
  }
  if (isSameAvatar(targetRow.avatar, nextAvatar)) {
    return { patch: {}, replaced: undefined };
  }
  return { patch: { avatar: nextAvatar }, replaced: targetRow.avatar };
}

export const updatePersonaMarkdown = mutation({
  args: {
    slug: v.string(),
    personaMarkdown: v.string(),
    sessionId: v.string(),
    name: v.optional(v.string()),
    color: v.optional(v.string()),
    cooldownSeconds: v.optional(v.number()),
    /*
      Omitted: keep the thumbnail. null: clear it (a copy of a built-in
      falls back to the built-in's icon).
    */
    avatar: v.optional(personaAvatarInputValidator),
  },
  returns: v.object({ savedSlug: v.string() }),
  handler: async (ctx, args) => {
    const ownerId = await resolveOwnerId(ctx, { claimedSessionId: args.sessionId });
    const validationError = validatePersonaMarkdown(args.personaMarkdown);
    if (validationError !== null) {
      throw new Error(validationError);
    }
    if (args.name !== undefined && args.name.trim().length === 0) {
      throw new Error("The persona needs a display name.");
    }
    if (args.color !== undefined && !/^#[0-9a-fA-F]{6}$/.test(args.color)) {
      throw new Error("The color must be a 6-digit hex value like #e11d48.");
    }
    if (
      args.cooldownSeconds !== undefined &&
      (args.cooldownSeconds < MIN_COOLDOWN_SECONDS || args.cooldownSeconds > MAX_COOLDOWN_SECONDS)
    ) {
      throw new Error(
        `The cooldown must be between ${MIN_COOLDOWN_SECONDS} and ${MAX_COOLDOWN_SECONDS} seconds.`,
      );
    }
    const row = await findPersonaBySlug(ctx, args.slug);
    if (row === null) {
      throw new Error(`No persona is registered under "${args.slug}".`);
    }
    const nowMs = Date.now();
    /*
      NEVER spread possibly-undefined values into a patch (the serializer
      silently drops undefined fields — build the object conditionally).
    */
    const typedFieldChanges = {
      ...(args.name !== undefined ? { name: args.name.trim() } : {}),
      ...(args.color !== undefined ? { color: args.color } : {}),
      ...(args.cooldownSeconds !== undefined ? { cooldownSeconds: args.cooldownSeconds } : {}),
    };

    /*
      A user copy: edit in place (owner only).
    */
    if (row.isBuiltIn === false) {
      if (row.createdBySessionId !== ownerId) {
        throw new Error("This persona belongs to a different session.");
      }
      const avatarChange = await resolveAvatarChange(ctx, {
        requested: args.avatar,
        targetRow: row,
      });
      await ctx.db.patch(row._id, {
        personaMarkdown: args.personaMarkdown,
        ...typedFieldChanges,
        ...avatarChange.patch,
        updatedAtMs: nowMs,
      });
      await deletePersonaAvatarImage(ctx, avatarChange.replaced);
      return { savedSlug: row.slug };
    }

    /*
      A built-in: fork (or update) the session's shadowing copy.
    */
    const copySlug = buildOwnerCopySlug({
      ownerId,
      builtInSlug: row.slug,
    });
    const existingCopy = await findPersonaBySlug(ctx, copySlug);
    if (existingCopy !== null) {
      const avatarChange = await resolveAvatarChange(ctx, {
        requested: args.avatar,
        targetRow: existingCopy,
      });
      await ctx.db.patch(existingCopy._id, {
        personaMarkdown: args.personaMarkdown,
        ...typedFieldChanges,
        ...avatarChange.patch,
        updatedAtMs: nowMs,
      });
      await deletePersonaAvatarImage(ctx, avatarChange.replaced);
      return { savedSlug: copySlug };
    }
    /*
      A new copy starts with the built-in's thumbnail unless the save sets one.
    */
    if (args.avatar !== undefined && args.avatar !== null) {
      await assertValidPersonaAvatar(ctx, { avatar: args.avatar, allowedOwnerRowId: null });
    }
    const copyAvatar =
      args.avatar === undefined || args.avatar === null ? row.avatar : args.avatar;
    await ctx.db.insert("agents", {
      slug: copySlug,
      name: row.name,
      color: row.color,
      capabilityMode: row.capabilityMode,
      personaMarkdown: args.personaMarkdown,
      cooldownSeconds: row.cooldownSeconds,
      ...typedFieldChanges,
      ...(copyAvatar !== undefined ? { avatar: copyAvatar } : {}),
      isBuiltIn: false,
      createdBySessionId: ownerId,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });
    return { savedSlug: copySlug };
  },
});

/*
  Discard a session's copy, un-shadowing the pristine built-in ("reset to
  default"). Returns the built-in's slug so the client can swap enablement
  back. Owner-only, copies only — built-ins cannot be deleted, and a
  created-from-scratch persona (no built-in behind it) has nothing to reset
  TO (deletePersona is its affordance).
*/
export const resetPersonaToBuiltIn = mutation({
  args: { slug: v.string(), sessionId: v.string() },
  returns: v.object({ builtInSlug: v.string() }),
  handler: async (ctx, args) => {
    const ownerId = await resolveOwnerId(ctx, { claimedSessionId: args.sessionId });
    const row = await findPersonaBySlug(ctx, args.slug);
    if (row === null) {
      throw new Error(`No persona is registered under "${args.slug}".`);
    }
    if (row.isBuiltIn !== false || row.createdBySessionId !== ownerId) {
      throw new Error("Only this session's customized personas can be reset.");
    }
    const builtInSlug = getShadowedBuiltInSlug(row);
    /*
      getShadowedBuiltInSlug is pure string mechanics — verify the shadowed
      built-in actually exists before deleting the only row that defines
      this persona (a created-from-scratch persona shadows nothing).
    */
    const builtInRow = builtInSlug === null ? null : await findPersonaBySlug(ctx, builtInSlug);
    if (builtInSlug === null || builtInRow === null) {
      throw new Error("This persona is not a copy of a built-in — delete it instead.");
    }
    await ctx.db.delete(row._id);
    await deletePersonaAvatarImage(ctx, row.avatar);
    return { builtInSlug };
  },
});

/*
  ---------------------------------------------------------------------------
  Created-from-scratch personas (create + delete; pure registry data)
  ---------------------------------------------------------------------------
*/

/*
  Sanity cap on how many personas one session may create. Well under the
  MAX_LISTED_PERSONAS listing bound so a session can never push its own
  picker past the page size.
*/
const MAX_CREATED_PERSONAS_PER_SESSION = 24;

/*
  Longest slug base derived from a persona name (before collision suffixes).
*/
const MAX_SLUG_BASE_LENGTH = 48;

/*
  How many collision suffixes to try before giving up (paranoia bound).
*/
const MAX_SLUG_COLLISION_ATTEMPTS = 50;

/*
  Lowercase-hyphen slug base from a display name ("Accessibility Checker" → "accessibility-checker").
*/
function slugifyPersonaName(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    /*
      Strip combining diacritics left behind by NFKD ("é" → "e").
    */
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_BASE_LENGTH)
    .replace(/-+$/, "");
  return base.length > 0 ? base : "agent";
}

/*
  First free `user/<ownerId>/<base>` slug for a created persona, suffixing
  on collision ("…/reviewer", "…/reviewer-2", …). A base that matches a
  built-in's base is ALSO a collision: `user/<ownerId>/<builtInBase>` is
  the copy-slug convention (buildOwnerCopySlug), and a created persona
  squatting on it would shadow the built-in in this owner's picker.
*/
async function findAvailableCreatedPersonaSlug(
  ctx: MutationCtx,
  { ownerId, name }: { ownerId: string; name: string },
): Promise<string> {
  const baseName = slugifyPersonaName(name);
  /*
    Check the fixture list, not just seeded rows — the seed may not have run.
  */
  const builtInBaseNames = new Set(
    BUILT_IN_PERSONAS.map((builtIn) => builtIn.slug.slice(builtIn.slug.indexOf("/") + 1)),
  );
  for (let attempt = 0; attempt < MAX_SLUG_COLLISION_ATTEMPTS; attempt += 1) {
    const candidateBase = attempt === 0 ? baseName : `${baseName}-${attempt + 1}`;
    if (builtInBaseNames.has(candidateBase)) {
      continue;
    }
    const isBuiltInSlugTaken =
      (await findPersonaBySlug(ctx, `builtin/${candidateBase}`)) !== null;
    if (isBuiltInSlugTaken) {
      continue;
    }
    const candidateSlug = `user/${ownerId}/${candidateBase}`;
    if ((await findPersonaBySlug(ctx, candidateSlug)) === null) {
      return candidateSlug;
    }
  }
  throw new Error("Could not find an available identifier for this persona — try a different name.");
}

/*
  Create a session-owned advisory persona from scratch. Same trust boundary
  as updatePersonaMarkdown (markdown size/structure, name, color, cooldown
  bounds — the structured form validates first for friendly inline messages).
  The new row is an ordinary registry row: capabilityMode is pinned to
  "advisory" server-side, and every downstream surface (picker, facepile,
  batched runner, findings, watch scopes) treats it as pure data — zero
  persona-conditional code. Returns the new slug so the client can enable it.
*/
export const createPersona = mutation({
  args: {
    sessionId: v.string(),
    name: v.string(),
    color: v.string(),
    cooldownSeconds: v.number(),
    personaMarkdown: v.string(),
    avatar: v.optional(storedPersonaAvatarValidator),
  },
  returns: v.object({ slug: v.string() }),
  handler: async (ctx, args) => {
    const ownerId = await resolveOwnerId(ctx, { claimedSessionId: args.sessionId });
    const validationError = validatePersonaMarkdown(args.personaMarkdown);
    if (validationError !== null) {
      throw new Error(validationError);
    }
    const trimmedName = args.name.trim();
    if (trimmedName.length === 0) {
      throw new Error("The persona needs a display name.");
    }
    if (!/^#[0-9a-fA-F]{6}$/.test(args.color)) {
      throw new Error("The color must be a 6-digit hex value like #e11d48.");
    }
    if (
      args.cooldownSeconds < MIN_COOLDOWN_SECONDS ||
      args.cooldownSeconds > MAX_COOLDOWN_SECONDS
    ) {
      throw new Error(
        `The cooldown must be between ${MIN_COOLDOWN_SECONDS} and ${MAX_COOLDOWN_SECONDS} seconds.`,
      );
    }
    const sessionRows = await ctx.db
      .query("agents")
      .withIndex("by_createdBySessionId", (q) => q.eq("createdBySessionId", ownerId))
      .take(MAX_CREATED_PERSONAS_PER_SESSION + 1);
    if (sessionRows.length > MAX_CREATED_PERSONAS_PER_SESSION) {
      throw new Error(
        `This session already has ${MAX_CREATED_PERSONAS_PER_SESSION} personas — delete one before creating another.`,
      );
    }
    const slug = await findAvailableCreatedPersonaSlug(ctx, {
      ownerId,
      name: trimmedName,
    });
    if (args.avatar !== undefined) {
      await assertValidPersonaAvatar(ctx, { avatar: args.avatar, allowedOwnerRowId: null });
    }
    const nowMs = Date.now();
    await ctx.db.insert("agents", {
      slug,
      name: trimmedName,
      color: args.color,
      capabilityMode: "advisory",
      personaMarkdown: args.personaMarkdown,
      cooldownSeconds: args.cooldownSeconds,
      ...(args.avatar !== undefined ? { avatar: args.avatar } : {}),
      isBuiltIn: false,
      createdBySessionId: ownerId,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });
    return { slug };
  },
});

/*
  Delete a session-owned persona row. Owner-only; built-ins can never be
  deleted (reset-only, via resetPersonaToBuiltIn on their copies). Findings
  the persona already left carry denormalized identity, so they stay
  readable; the client drops the slug from its enablement list.
*/
export const deletePersona = mutation({
  args: { slug: v.string(), sessionId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const ownerId = await resolveOwnerId(ctx, { claimedSessionId: args.sessionId });
    const row = await findPersonaBySlug(ctx, args.slug);
    if (row === null) {
      throw new Error(`No persona is registered under "${args.slug}".`);
    }
    if (row.isBuiltIn !== false) {
      throw new Error("Built-in agents cannot be deleted.");
    }
    if (row.createdBySessionId !== ownerId) {
      throw new Error("This persona belongs to a different session.");
    }
    await ctx.db.delete(row._id);
    await deletePersonaAvatarImage(ctx, row.avatar);
    return null;
  },
});

/*
  `isBuiltIn` is OPTIONAL in the payload on purpose: /api/personas narrows
  this payload with a `persona is PersonaRow` type predicate against its own
  (narrower) row type — a required extra field would break that assignability.
  toPersonaPayload always populates it; treat undefined as built-in.
*/
const personaPayloadValidator = v.object({
  slug: v.string(),
  name: v.string(),
  color: v.string(),
  capabilityMode: v.literal("advisory"),
  personaMarkdown: v.string(),
  cooldownSeconds: v.number(),
  isBuiltIn: v.optional(v.boolean()),
  isUserCreated: v.optional(v.boolean()),
  avatar: v.optional(personaAvatarPayloadValidator),
});

interface PersonaPayload {
  slug: string;
  name: string;
  color: string;
  capabilityMode: "advisory";
  personaMarkdown: string;
  cooldownSeconds: number;
  /*
    Optional in the TYPE (not the data) — see the validator note above.
  */
  isBuiltIn?: boolean;
  /*
    True for a session's created-from-scratch personas (deletable; no
    built-in behind them). Populated by listPersonas only — the picker is
    the one surface that offers delete vs reset; the runner doesn't care.
  */
  isUserCreated?: boolean;
  /*
    Thumbnail, images resolved to a serving URL. Absent: initials fallback.
  */
  avatar?: PersonaAvatarPayload;
}

async function toPersonaPayload(
  ctx: QueryCtx,
  row: Doc<"agents">,
): Promise<PersonaPayload> {
  const avatar = await toPersonaAvatarPayload(ctx, row.avatar);
  return {
    slug: row.slug,
    name: row.name,
    color: row.color,
    capabilityMode: row.capabilityMode,
    personaMarkdown: row.personaMarkdown,
    cooldownSeconds: row.cooldownSeconds,
    isBuiltIn: row.isBuiltIn !== false,
    ...(avatar !== undefined ? { avatar } : {}),
  };
}

/*
  Upper bound on picker rows (v0: four built-ins; marketplace pages later).
*/
const MAX_LISTED_PERSONAS = 64;

/*
  The personas the given session's picker shows: every built-in EXCEPT those
  shadowed by one of the session's copies, plus the session's copies and
  created-from-scratch personas. A copy sorts where its built-in would (same
  picker position, deterministic); created personas sort after the built-ins
  by their own slug ("user/…" > "builtin/…"). Without a sessionId (or for
  sessions with no rows of their own) this is simply the built-ins, ordered
  by slug.
*/
export const listPersonas = query({
  args: { sessionId: v.optional(v.string()) },
  returns: v.array(personaPayloadValidator),
  handler: async (ctx, args) => {
    /*
      Optional by design: a caller with neither an identity nor a claimed id
      (and every caller at all in strict mode) simply gets the built-ins.
    */
    const ownerId = await resolveOwnerIdOrNull(ctx, { claimedSessionId: args.sessionId });
    const allRows = await ctx.db
      .query("agents")
      .withIndex("by_slug")
      .take(MAX_LISTED_PERSONAS);
    const builtIns = allRows.filter((row) => row.isBuiltIn !== false);
    const sessionCopies =
      ownerId === null
        ? []
        : await ctx.db
            .query("agents")
            .withIndex("by_createdBySessionId", (q) =>
              q.eq("createdBySessionId", ownerId),
            )
            .take(MAX_LISTED_PERSONAS);
    const builtInSlugs = new Set(builtIns.map((row) => row.slug));
    const shadowedSlugs = new Set(
      sessionCopies
        .map(getShadowedBuiltInSlug)
        .filter((slug): slug is string => slug !== null),
    );
    const visibleRows = [
      ...builtIns.filter((row) => !shadowedSlugs.has(row.slug)),
      ...sessionCopies,
    ];
    const sortedEntries = visibleRows
      .map((row) => {
        /*
          getShadowedBuiltInSlug is pure string mechanics; a session row is a
          real shadowing copy only when that built-in actually exists.
          Everything else the session owns is a created-from-scratch persona.
        */
        const shadowedSlug = getShadowedBuiltInSlug(row);
        const isShadowingCopy = shadowedSlug !== null && builtInSlugs.has(shadowedSlug);
        return {
          row,
          sortKey: isShadowingCopy && shadowedSlug !== null ? shadowedSlug : row.slug,
          isUserCreated: row.isBuiltIn === false && !isShadowingCopy,
        };
      })
      .sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1));
    return await Promise.all(
      sortedEntries.map(async (entry) => ({
        ...(await toPersonaPayload(ctx, entry.row)),
        isUserCreated: entry.isUserCreated,
      })),
    );
  },
});

/*
  Registry rows for the runner (unknown slugs are silently absent).
*/
export const getPersonasBySlugs = query({
  args: { slugs: v.array(v.string()) },
  returns: v.array(personaPayloadValidator),
  handler: async (ctx, args) => {
    const rows: Doc<"agents">[] = [];
    for (const slug of args.slugs.slice(0, MAX_PERSONAS_PER_HEARTBEAT)) {
      const row = await ctx.db
        .query("agents")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .unique();
      if (row !== null) {
        rows.push(row);
      }
    }
    return await Promise.all(
      rows
        .sort((a, b) => (a.slug < b.slug ? -1 : 1))
        .map((row) => toPersonaPayload(ctx, row)),
    );
  },
});

/*
  ---------------------------------------------------------------------------
  Persona presence
  ---------------------------------------------------------------------------
*/

async function assertLiveDocument(
  ctx: MutationCtx | QueryCtx,
  documentId: Id<"documents">,
): Promise<void> {
  const document = await ctx.db.get(documentId);
  if (document === null) {
    throw new Error(`Document ${documentId} does not exist.`);
  }
}

async function findPersonaBySlug(
  ctx: MutationCtx | QueryCtx,
  slug: string,
): Promise<Doc<"agents"> | null> {
  return await ctx.db
    .query("agents")
    .withIndex("by_slug", (q) => q.eq("slug", slug))
    .unique();
}

/*
  Keep the enabled personas alive on the roster. Called by the client on an
  interval while personas are enabled for the open document.

  Writes IDENTITY data only for personas that have none yet (first join —
  updateRoomUser drops writes for users who never heartbeat, hence heartbeat
  first). For personas already on the roster this is heartbeat-only, so a
  status the runner just wrote ("reading"/"thinking") is never clobbered
  back to "idle" by a concurrent keep-alive tick.
*/
export const heartbeatPersonas = mutation({
  args: { documentId: v.id("documents"), slugs: v.array(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    await assertLiveDocument(ctx, args.documentId);
    const roomId = args.documentId as string;
    const roster = await presence.listRoom(ctx, roomId, false);
    for (const slug of args.slugs.slice(0, MAX_PERSONAS_PER_HEARTBEAT)) {
      const persona = await findPersonaBySlug(ctx, slug);
      if (persona === null) {
        continue;
      }
      const userId = buildPersonaPresenceUserId({ slug, documentId: args.documentId });
      await presence.heartbeat(
        ctx,
        roomId,
        userId,
        `persona-session:${slug}:${roomId}`,
        PERSONA_HEARTBEAT_INTERVAL_MS,
      );
      const entry = roster.find((member) => member.userId === userId);
      /*
        listRoom's TYPED return omits `data` (the component validator only
        exposes userId/online/lastDisconnected) even though the row carries
        it at runtime — read it through a widening cast; worst case (no
        data surfaced) we re-write the identity, which is harmless.
      */
      const hasIdentityData =
        entry !== undefined && (entry as { data?: unknown }).data !== undefined;
      if (!hasIdentityData) {
        await presence.updateRoomUser(ctx, roomId, userId, {
          name: persona.name,
          color: persona.color,
          isAgent: true,
          status: "idle",
        });
      }
    }
    return null;
  },
});

/*
  Runner lifecycle transitions (reading → thinking → idle), written by the
  /api/personas route around its one batched analysis call. Presence writes
  happen on STATE TRANSITIONS only (~3 per persona per run — §3.5 fan-out
  cost note). `selectedBlockId`, when given, points the persona's existing
  block-presence chrome at the block its top finding targets.
*/
export const setPersonaStatus = mutation({
  args: {
    documentId: v.id("documents"),
    slug: v.string(),
    status: personaStatusValidator,
    selectedBlockId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await assertLiveDocument(ctx, args.documentId);
    const persona = await findPersonaBySlug(ctx, args.slug);
    if (persona === null) {
      return null;
    }
    const roomId = args.documentId as string;
    const userId = buildPersonaPresenceUserId({ slug: args.slug, documentId: args.documentId });
    await presence.heartbeat(
      ctx,
      roomId,
      userId,
      `persona-session:${args.slug}:${roomId}`,
      PERSONA_HEARTBEAT_INTERVAL_MS,
    );
    await presence.updateRoomUser(ctx, roomId, userId, {
      name: persona.name,
      color: persona.color,
      isAgent: true,
      status: args.status,
      ...(args.selectedBlockId !== undefined ? { selectedBlockId: args.selectedBlockId } : {}),
    });
    return null;
  },
});
