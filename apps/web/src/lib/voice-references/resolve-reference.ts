import { colorMatchesName } from "./color-names";
import {
  findDwellTarget,
  SPOKEN_DWELL_WINDOW_MS,
  type CanvasTarget,
  type TrailSample,
} from "./pointer-trail";
import { isScopedBy, type ReferenceBlockKind, type ReferenceMatch } from "./scan-references";

/*
  Turns one spoken reference into the thing it means, using what the person
  could see: the drafts in their viewport (in reading order), the sections
  in those drafts with their colours, and the pointer trail.

  Pure: the canvas is passed in as a snapshot (canvas-targets.ts reads it
  from the DOM), so every rule here is unit-tested without a browser.
*/

export type ReferenceTargetLevel = "draft" | "section" | "block";

export interface ReferenceTarget {
  documentId: string;
  /*
    Absent for a whole draft.
  */
  blockId?: string;
  level: ReferenceTargetLevel;
}

export interface SnapshotFrame {
  documentId: string;
  name: string;
}

export interface SnapshotSection {
  documentId: string;
  sectionId: string;
  background: string | null;
  /*
    Every fill that covers a real share of the section (inner bands, cards,
    a banner block, the average colour of a photo), so "the green one"
    finds a section whose colour is not on its own background.
  */
  fills?: { color: string; share: number }[];
  headingColor: string | null;
  buttonColor: string | null;
  blockIdsByKind: Partial<Record<ReferenceBlockKind, string>>;
}

export interface CanvasSnapshot {
  /*
    Drafts in the viewport, in reading order (top row first, left to right).
  */
  frames: SnapshotFrame[];
  /*
    Every draft on the canvas in the same order, in view or not. "The third
    one" falls back to these, as a guess, when zoom leaves fewer in view.
  */
  allFrames?: SnapshotFrame[];
  sections: SnapshotSection[];
}

export type ReferenceStatus = "resolved" | "guess" | "ambiguous" | "unresolved" | "pending";

export interface ResolvedReference {
  key: string;
  status: ReferenceStatus;
  target: ReferenceTarget | null;
  /*
    For "ambiguous": every match, so the person can pick one.
  */
  candidates: ReferenceTarget[];
  /*
    Plain words for the hover card: why this thing was chosen.
  */
  reason: string;
}

const ORDINAL_WORDS = ["1st", "2nd", "3rd", "4th", "5th"];

/*
  How long after a "looks" phrase ("the blue section") to keep listening
  for a scope ("…from the third email") before deciding it is ambiguous.
*/
const PENDING_SCOPE_CHARACTERS = 24;

/*
  How much of a section a fill must cover to count as its colour.
*/
export const MIN_FILL_SHARE = 0.2;

export function targetsEqual(a: ReferenceTarget | null, b: ReferenceTarget | null): boolean {
  return a !== null && b !== null && a.documentId === b.documentId && a.blockId === b.blockId;
}

function fromCanvasTarget(target: CanvasTarget): ReferenceTarget {
  if (target.blockId === undefined) {
    return { documentId: target.documentId, level: "draft" };
  }
  return {
    documentId: target.documentId,
    blockId: target.blockId,
    level: target.blockType === "section" ? "section" : "block",
  };
}

function draftOf(target: ReferenceTarget): string {
  return target.documentId;
}

export interface ResolveInput {
  text: string;
  matches: ReferenceMatch[];
  index: number;
  /*
    References already resolved earlier in the same sentence, by key.
  */
  earlier: Map<string, ResolvedReference>;
  trail: TrailSample[];
  now: number;
  isListening: boolean;
  snapshot: CanvasSnapshot;
  /*
    Typed text has no recognition lag, so it reads a shorter window.
  */
  dwellWindowMs?: number;
}

function lastResolvedBefore({
  matches,
  index,
  earlier,
  wantNonDraft,
}: {
  matches: ReferenceMatch[];
  index: number;
  earlier: Map<string, ResolvedReference>;
  wantNonDraft: boolean;
}): ResolvedReference | null {
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const reference = earlier.get(matches[cursor].key);
    if (reference?.target === null || reference === undefined) {
      continue;
    }
    if (reference.status !== "resolved" && reference.status !== "guess") {
      continue;
    }
    if (wantNonDraft && reference.target.level === "draft") {
      continue;
    }
    return reference;
  }
  return null;
}

export function resolveReference(input: ResolveInput): ResolvedReference {
  const { text, matches, index, earlier, trail, now, isListening, snapshot } = input;
  const match = matches[index];
  const windowMs = input.dwellWindowMs ?? SPOKEN_DWELL_WINDOW_MS;
  const base = { key: match.key, candidates: [] as ReferenceTarget[] };

  switch (match.kind) {
    case "pointer": {
      let dwell = null;
      if (match.level !== null) {
        dwell = findDwellTarget({ samples: trail, now, level: match.level, windowMs });
      } else {
        /*
          A bare "this": an image or button under the pointer is the thing;
          on text or padding it is the section around it; between sections
          it is the draft.
        */
        const block = findDwellTarget({ samples: trail, now, level: "block", windowMs });
        dwell =
          block !== null && (block.target.blockType === "image" || block.target.blockType === "button")
            ? block
            : (findDwellTarget({ samples: trail, now, level: "section", windowMs }) ??
              findDwellTarget({ samples: trail, now, level: "draft", windowMs }));
      }
      if (dwell === null) {
        return {
          ...base,
          status: "unresolved",
          target: null,
          reason: `Nothing was under your pointer when you said “${match.word}”`,
        };
      }
      let target = fromCanvasTarget(dwell.target);
      if (match.blockKind !== null && dwell.target.sectionId !== undefined) {
        const section = snapshot.sections.find((entry) => entry.sectionId === dwell.target.sectionId);
        const blockId = section?.blockIdsByKind[match.blockKind];
        if (blockId !== undefined && dwell.target.blockType !== match.blockKind) {
          target = { documentId: dwell.target.documentId, blockId, level: "block" };
        }
      }
      return {
        ...base,
        status: dwell.isGuess ? "guess" : "resolved",
        target,
        reason: dwell.isGuess
          ? "Best guess: the last thing you pointed at"
          : match.word === "here"
            ? "Where you were pointing"
            : `You pointed at it as you said “${match.word}”`,
      };
    }

    case "ordinal": {
      const frames = snapshot.frames;
      const position =
        match.position === "last"
          ? frames.length - 1
          : match.position === "middle"
            ? Math.floor((frames.length - 1) / 2)
            : match.position;
      const frame = frames[position];
      if (frame === undefined) {
        const allFrames = snapshot.allFrames ?? [];
        const fallbackPosition =
          match.position === "last"
            ? allFrames.length - 1
            : match.position === "middle"
              ? Math.floor((allFrames.length - 1) / 2)
              : match.position;
        const fallback = allFrames[fallbackPosition];
        if (fallback !== undefined) {
          return {
            ...base,
            status: "guess",
            target: { documentId: fallback.documentId, level: "draft" },
            reason: `Only ${frames.length} draft${frames.length === 1 ? " is" : "s are"} in view, so this is the ${ORDINAL_WORDS[fallbackPosition] ?? `#${fallbackPosition + 1}`} on the whole canvas`,
          };
        }
        return {
          ...base,
          status: "unresolved",
          target: null,
          reason: `Only ${frames.length} draft${frames.length === 1 ? " is" : "s are"} in view`,
        };
      }
      return {
        ...base,
        status: "resolved",
        target: { documentId: frame.documentId, level: "draft" },
        reason:
          match.position === "last"
            ? "The last draft in your view"
            : match.position === "middle"
              ? "The middle draft in your view"
              : `The ${ORDINAL_WORDS[position] ?? `#${position + 1}`} draft from the left in your view`,
      };
    }

    case "side": {
      const frames = snapshot.frames;
      const mentioned = lastResolvedBefore({ matches, index, earlier, wantNonDraft: false });
      const anchor =
        mentioned?.target ??
        (() => {
          const dwell = findDwellTarget({ samples: trail, now, level: "draft", windowMs: 1200 });
          return dwell === null ? null : fromCanvasTarget(dwell.target);
        })();
      const anchorIndex = anchor === null ? -1 : frames.findIndex((frame) => frame.documentId === draftOf(anchor));
      if (anchorIndex > -1) {
        const neighbour = frames[match.side === "right" ? anchorIndex + 1 : anchorIndex - 1];
        if (neighbour !== undefined) {
          return {
            ...base,
            status: "resolved",
            target: { documentId: neighbour.documentId, level: "draft" },
            reason: `The draft to the ${match.side} of ${mentioned !== null ? "the one you just mentioned" : "the one you were pointing at"}`,
          };
        }
      }
      const edge = match.side === "right" ? frames[frames.length - 1] : frames[0];
      if (edge === undefined) {
        return { ...base, status: "unresolved", target: null, reason: "No drafts are in view" };
      }
      return {
        ...base,
        status: "resolved",
        target: { documentId: edge.documentId, level: "draft" },
        reason: `The ${match.side}most draft in your view`,
      };
    }

    case "anaphora": {
      const previous =
        lastResolvedBefore({ matches, index, earlier, wantNonDraft: true }) ??
        lastResolvedBefore({ matches, index, earlier, wantNonDraft: false });
      if (previous === null || previous.target === null) {
        return { ...base, status: "unresolved", target: null, reason: "“It” has nothing to refer back to yet" };
      }
      return {
        ...base,
        status: previous.status,
        target: previous.target,
        reason: "“It” refers back to what you mentioned before",
      };
    }

    case "looks": {
      const next = matches[index + 1];
      let scopeDocumentId: string | null = null;
      if (isScopedBy({ text, match, next })) {
        const scope = resolveReference({ ...input, index: index + 1 });
        if (scope.target !== null) {
          scopeDocumentId = scope.target.documentId;
        }
      }
      const field =
        match.attribute === "background"
          ? "background"
          : match.attribute === "heading"
            ? "headingColor"
            : "buttonColor";
      const candidates: ReferenceTarget[] = [];
      for (const section of snapshot.sections) {
        if (scopeDocumentId !== null && section.documentId !== scopeDocumentId) {
          continue;
        }
        const matchesFill =
          field === "background" &&
          (section.fills ?? []).some(
            (fill) => fill.share >= MIN_FILL_SHARE && colorMatchesName({ color: fill.color, name: match.color }),
          );
        if (!matchesFill && !colorMatchesName({ color: section[field], name: match.color })) {
          continue;
        }
        let candidate: ReferenceTarget;
        if (match.level === "draft") {
          candidate = { documentId: section.documentId, level: "draft" };
        } else if (match.level === "block" && match.attribute !== "background") {
          const blockId = section.blockIdsByKind[match.attribute];
          candidate =
            blockId === undefined
              ? { documentId: section.documentId, blockId: section.sectionId, level: "section" }
              : { documentId: section.documentId, blockId, level: "block" };
        } else {
          candidate = { documentId: section.documentId, blockId: section.sectionId, level: "section" };
        }
        if (!candidates.some((existing) => targetsEqual(existing, candidate))) {
          candidates.push(candidate);
        }
      }
      const article = /^[aeiou]/.test(match.color) ? "an" : "a";
      /*
        A background match may come from a photo or an inner band, so it is
        described as the colour itself rather than "a teal background".
      */
      const isBackground = match.attribute === "background";
      const scopeName =
        scopeDocumentId === null
          ? ""
          : ` in ${snapshot.frames.find((frame) => frame.documentId === scopeDocumentId)?.name ?? "that draft"}`;
      const stillSpeaking =
        isListening && scopeDocumentId === null && text.slice(match.end).trim().length < PENDING_SCOPE_CHARACTERS;
      if (stillSpeaking && candidates.length !== 1) {
        return {
          ...base,
          status: "pending",
          target: null,
          candidates,
          reason: "Still listening, in case you say which draft",
        };
      }
      if (candidates.length === 1) {
        return { ...base, status: "resolved", target: candidates[0], reason: `Matched “${match.color}${isBackground ? "" : ` ${match.attribute}`}”${scopeName}` };
      }
      if (candidates.length === 0) {
        return { ...base, status: "unresolved", target: null, reason: isBackground
            ? `Nothing in view is ${match.color}${scopeName}`
            : `Nothing in view has ${article} ${match.color} ${match.attribute}${scopeName}`,
        };
      }
      return {
        ...base,
        status: "ambiguous",
        target: null,
        candidates,
        reason: isBackground
          ? `${candidates.length} things in view are ${match.color}. Pick one.`
          : `${candidates.length} things in view have ${article} ${match.color} ${match.attribute}. Pick one.`,
      };
    }
  }
}

/*
  Resolves every match in order, reusing a binding already made for the same
  words (so the pointer moving on never changes what an earlier "this"
  meant). Pending and unresolved references are retried each pass.
*/
export function resolveAll({
  text,
  matches,
  previous,
  trail,
  now,
  isListening,
  snapshot,
  dwellWindowMs,
}: Omit<ResolveInput, "index" | "earlier"> & { previous: Map<string, ResolvedReference> }): Map<
  string,
  ResolvedReference
> {
  const resolved = new Map<string, ResolvedReference>();
  matches.forEach((match, index) => {
    const kept = previous.get(match.key);
    if (kept !== undefined && kept.status !== "pending") {
      resolved.set(match.key, kept);
      return;
    }
    resolved.set(
      match.key,
      resolveReference({ text, matches, index, earlier: resolved, trail, now, isListening, snapshot, dwellWindowMs }),
    );
  });
  return resolved;
}
