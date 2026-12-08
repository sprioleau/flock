/*
  Pure helpers for PersonaCursorOverlay (multi-agent v1 persona cursors) —
  kept dependency-free (beyond the lib-level finding-presentation timing
  contract) so the deterministic-anchor contract is unit-testable (vitest
  runs node-env, no DOM/Convex).
*/

import { FINDING_DWELL_MS } from "@/lib/personas/finding-presentation";

/*
  FNV-1a 32-bit — deterministic anchor jitter (same hash as presence identity).
*/
export function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/*
  The persona slug inside a presence userId (`persona:<slug>:<documentId>`,
  where the slug itself may contain slashes and NO colons — see
  convex/personas.ts buildPersonaPresenceUserId), or null for non-persona
  roster members.
*/
export function extractPersonaSlugFromPresenceUserId(userId: string): string | null {
  const prefix = "persona:";
  if (!userId.startsWith(prefix)) {
    return null;
  }
  const lastColonIndex = userId.lastIndexOf(":");
  if (lastColonIndex <= prefix.length) {
    return null;
  }
  return userId.slice(prefix.length, lastColonIndex);
}

/*
  Deterministic hover anchor for a finding: block-rect fractions hashed from
  the Convex finding id, biased toward the block's right half (over the
  content, off the leading text). Every collaborator's tab computes the SAME
  spot — that's what keeps the hover cross-collaborator-consistent with zero
  presence writes.
*/
export function buildFindingHoverAnchor(findingId: string): { x: number; y: number } {
  const hash = hashString(findingId);
  return {
    x: 0.55 + ((hash % 1000) / 1000) * 0.3,
    y: 0.3 + (((hash >>> 10) % 1000) / 1000) * 0.3,
  };
}

/*
  Stable per-persona horizontal lane for the reading walk (block-rect x
  fraction) so two personas walking at once don't stack on one point.
*/
export function buildReadingLaneX(slug: string): number {
  return 0.3 + ((hashString(slug) % 100) / 100) * 0.4;
}

/*
  How long an idle persona cursor PRESENTS a fresh finding (hovers its
  target block) before fading out. Owner rule (2026-07-31): cursors are
  visible only while a persona is actively looking at something — a run's
  reading/thinking phases, plus this bounded presentation beat right after a
  finding lands — never camped indefinitely on an open finding.
*/
export const PRESENTATION_WINDOW_MS = 8_000;

/*
  Milliseconds of presentation left for a finding, measured from its
  server-stamped createdAtMs. 0 ⇒ the window has passed (cursor fades).

  Cross-tab consistency argument: createdAtMs is written server-side
  (personaFindings.recordFindings), so every collaborator's tab computes the
  same window from the same timestamp — the fade stays client-side timing
  with zero presence writes. Client-clock skew shifts the window by the skew
  amount (bounded, cosmetic); a timestamp that reads as FUTURE on this
  client's clock (clock behind the server) clamps to the full window rather
  than extending it.
*/
export function getPresentationRemainingMs({
  findingCreatedAtMs,
  nowMs,
}: {
  findingCreatedAtMs: number;
  nowMs: number;
}): number {
  const elapsedMs = nowMs - findingCreatedAtMs;
  if (elapsedMs <= 0) {
    return PRESENTATION_WINDOW_MS; /* future-stamped (clock skew): full window */
  }
  return Math.max(0, PRESENTATION_WINDOW_MS - elapsedMs);
}

/*
  The two beats of a finding's presentation (owner feedback 2026-07-31 —
  the legible wander → dwell → select → post flow), derived from the same
  server-stamped `createdAtMs` clock as the window itself:

  - "dwell":  the first FINDING_DWELL_MS — the cursor hovers AROUND the
    found block ("it found something there") with no selection chrome yet;
  - "select": the rest of the window — the cursor settles and the persona's
    presence-level selection reads on the block, right before the card posts
    (FINDING_CARD_REVEAL_MS ≥ FINDING_DWELL_MS in finding-presentation.ts);
  - "closed": the window has passed (or there is no finding) — cursor fades.
*/
export type FindingPresentationPhase = "dwell" | "select" | "closed";

export function getPresentationPhase({
  findingCreatedAtMs,
  nowMs,
}: {
  findingCreatedAtMs: number;
  nowMs: number;
}): FindingPresentationPhase {
  if (findingCreatedAtMs === 0) {
    return "closed"; /* 0 = no finding */
  }
  if (getPresentationRemainingMs({ findingCreatedAtMs, nowMs }) <= 0) {
    return "closed";
  }
  const elapsedMs = nowMs - findingCreatedAtMs;
  /*
    Future-stamped (clock skew, elapsed < 0) reads as the dwell beat — the
    whole presentation still plays once the local clock catches up.
  */
  return elapsedMs >= FINDING_DWELL_MS ? "select" : "dwell";
}

/*
  Milliseconds until the presentation phase next changes (dwell → select, or
  select → closed), or null when it never will (already closed). Feeds the
  one-timeout-per-boundary subscription in the cursor overlay — no ticking.
*/
export function getMsUntilPresentationPhaseChange({
  findingCreatedAtMs,
  nowMs,
}: {
  findingCreatedAtMs: number;
  nowMs: number;
}): number | null {
  const phase = getPresentationPhase({ findingCreatedAtMs, nowMs });
  if (phase === "closed") {
    return null;
  }
  const dwellEndsAtMs = findingCreatedAtMs + FINDING_DWELL_MS;
  const windowEndsAtMs = findingCreatedAtMs + PRESENTATION_WINDOW_MS;
  const nextBoundaryAtMs = phase === "dwell" ? Math.min(dwellEndsAtMs, windowEndsAtMs) : windowEndsAtMs;
  return Math.max(1, nextBoundaryAtMs - nowMs);
}

/*
  A label pill's resting box in overlay pixels, before any stacking offset.
*/
export interface PresencePillBox {
  id: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

/*
  Several agents at once: pills must never sit on top of each other. Pills
  are placed in a stable order (by id, so a pill never jumps over another as
  they glide) and each one that would overlap an already placed pill drops
  below it, with a small gap. Other agents' pointers are obstacles too (a
  pill never hides under another agent's arrow); a pill ignores its own
  pointer, which it tucks under by design. Returns the vertical offset per
  pill id; 0 means it stays where its cursor put it.
*/
export function stackPresencePills({
  pills,
  pointers = [],
  gapPx,
}: {
  pills: readonly PresencePillBox[];
  pointers?: readonly PresencePillBox[];
  gapPx: number;
}): Map<string, number> {
  const offsets = new Map<string, number>();
  const placed: Array<{ id: string; left: number; top: number; right: number; bottom: number }> =
    pointers.map((pointer) => ({
      id: pointer.id,
      left: pointer.left,
      top: pointer.top,
      right: pointer.left + pointer.width,
      bottom: pointer.top + pointer.height,
    }));
  const ordered = [...pills].sort((first, second) => (first.id < second.id ? -1 : first.id > second.id ? 1 : 0));
  for (const pill of ordered) {
    let top = pill.top;
    let hasMoved = true;
    while (hasMoved) {
      hasMoved = false;
      for (const box of placed) {
        if (box.id === pill.id) {
          continue;
        }
        const isOverlapping =
          pill.left < box.right + gapPx &&
          pill.left + pill.width + gapPx > box.left &&
          top < box.bottom + gapPx &&
          top + pill.height + gapPx > box.top;
        if (isOverlapping) {
          top = box.bottom + gapPx;
          hasMoved = true;
        }
      }
    }
    placed.push({ id: pill.id, left: pill.left, top, right: pill.left + pill.width, bottom: top + pill.height });
    offsets.set(pill.id, top - pill.top);
  }
  return offsets;
}
