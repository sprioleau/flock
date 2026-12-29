/*
  A short memory of what the pointer was over, so a spoken "this" binds to
  what you were pointing at WHEN YOU SAID IT rather than where the pointer
  is when the words finally arrive (speech recognition lags the voice by a
  few hundred milliseconds, and people keep moving while they talk).

  The canvas is sampled on a timer (about every 50 ms) while dictation runs.
  A reference picks the target the pointer dwelled on longest in the last
  window; with nothing in the window it falls back to the most recent target
  of any age and marks the result as a guess.
*/

export interface CanvasTarget {
  documentId: string;
  sectionId?: string;
  blockId?: string;
  blockType?: string;
}

export interface TrailSample {
  time: number;
  target: CanvasTarget | null;
}

export type TrailLevel = "draft" | "section" | "block";

export interface DwellResult {
  target: CanvasTarget;
  isGuess: boolean;
}

export const TRAIL_RETENTION_MS = 4000;
export const SPOKEN_DWELL_WINDOW_MS = 700;

/*
  The target at one level of detail, as a key two samples can share.
  "block" falls back to the section when the pointer was on a section's
  padding rather than a block inside it.
*/
export function targetAtLevel({
  target,
  level,
}: {
  target: CanvasTarget;
  level: TrailLevel;
}): CanvasTarget | null {
  if (level === "draft") {
    return { documentId: target.documentId };
  }
  if (level === "section") {
    return target.sectionId === undefined
      ? null
      : { documentId: target.documentId, sectionId: target.sectionId, blockId: target.sectionId, blockType: "section" };
  }
  if (target.blockId !== undefined) {
    return target;
  }
  return targetAtLevel({ target, level: "section" });
}

function targetKey(target: CanvasTarget): string {
  return `${target.documentId}/${target.blockId ?? ""}`;
}

export function pruneTrail({ samples, now }: { samples: TrailSample[]; now: number }): TrailSample[] {
  return samples.filter((sample) => now - sample.time <= TRAIL_RETENTION_MS);
}

export function findDwellTarget({
  samples,
  now,
  level,
  windowMs = SPOKEN_DWELL_WINDOW_MS,
}: {
  samples: TrailSample[];
  now: number;
  level: TrailLevel;
  windowMs?: number;
}): DwellResult | null {
  const counts = new Map<string, { target: CanvasTarget; count: number; lastTime: number }>();
  for (const sample of samples) {
    if (sample.target === null || now - sample.time > windowMs) {
      continue;
    }
    const target = targetAtLevel({ target: sample.target, level });
    if (target === null) {
      continue;
    }
    const key = targetKey(target);
    const entry = counts.get(key);
    if (entry === undefined) {
      counts.set(key, { target, count: 1, lastTime: sample.time });
    } else {
      entry.count += 1;
      entry.lastTime = sample.time;
    }
  }
  let best: { target: CanvasTarget; count: number; lastTime: number } | null = null;
  for (const entry of counts.values()) {
    if (
      best === null ||
      entry.count > best.count ||
      (entry.count === best.count && entry.lastTime > best.lastTime)
    ) {
      best = entry;
    }
  }
  if (best !== null) {
    return { target: best.target, isGuess: false };
  }
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    const sample = samples[index];
    if (sample.target === null) {
      continue;
    }
    const target = targetAtLevel({ target: sample.target, level });
    if (target !== null) {
      return { target, isGuess: true };
    }
  }
  return null;
}

/*
  What resting the pointer on something points at, the same in every way of
  talking to the agent: an image or a button is the thing itself, anything
  else in a section (text, padding, a column) is the whole section, and the
  space between sections is the draft. Clicking marks one exact block
  instead, so a click never goes through this.
*/
export function liftRestingTarget(target: CanvasTarget): CanvasTarget {
  if (target.blockType === "image" || target.blockType === "button" || target.blockType === "section") {
    return target;
  }
  if (target.sectionId !== undefined) {
    return { documentId: target.documentId, sectionId: target.sectionId, blockId: target.sectionId, blockType: "section" };
  }
  return { documentId: target.documentId };
}
