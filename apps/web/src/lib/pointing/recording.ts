import { MAX_RECORDING_STEPS, type RecordingStep } from "./pointed-context";
import type { Rect } from "./blocks-in-area";

/*
  Turns a recording into what the agent reads: what was said, and what was
  clicked or pointed at as it was said. Pure, so the timing can be tested
  without a microphone.
*/

export interface SpokenWord {
  text: string;
  atMs: number;
}

/*
  Recognition hears a word a moment after it is said.
*/
const HEARD_LATE_MS = 500;

/*
  People start the sentence just before they point.
*/
const SAID_BEFORE_MS = 700;
const SAID_AFTER_MS = 6000;
const MAX_SAID_LENGTH = 280;

/*
  Keeps when each word was first heard. Results arrive as guesses that get
  rewritten until they are final, so a word keeps the time of the first
  guess in its place. A browser that stops listening after a pause is
  started again, which begins a new list of results.
*/
export function createWordClock() {
  const finished: SpokenWord[] = [];
  let current: SpokenWord[][] = [];

  function read(): SpokenWord[] {
    return [...finished, ...current.flat()];
  }

  return {
    hear({ phrases, atMs }: { phrases: string[]; atMs: number }): void {
      current = phrases.map((phrase, phraseIndex) =>
        phrase
          .trim()
          .split(/\s+/)
          .filter((word) => word !== "")
          .map((text, wordIndex) => ({ text, atMs: current[phraseIndex]?.[wordIndex]?.atMs ?? Math.max(0, atMs - HEARD_LATE_MS) })),
      );
    },
    endSession(): void {
      finished.push(...current.flat());
      current = [];
    },
    read,
  };
}

export function readTranscript(words: readonly SpokenWord[]): string {
  return words.map((word) => word.text).join(" ");
}

/*
  A moment on the canvas. `box` and `spot` are shares of the draft, so the
  picture can be drawn after the recording ends wherever the canvas is then.
*/
export interface RecordedMoment {
  step: Omit<RecordingStep, "said" | "frameIndex">;
  box: Rect;
  spot: { x: number; y: number };
}

/*
  Every click is kept ahead of the places the pointer only rested on.
*/
export function trimMoments(moments: readonly RecordedMoment[]): RecordedMoment[] {
  if (moments.length <= MAX_RECORDING_STEPS) {
    return [...moments];
  }
  const ranked = [...moments].sort((first, second) => Number(second.step.action === "click") - Number(first.step.action === "click"));
  const kept = new Set(ranked.slice(0, MAX_RECORDING_STEPS));
  return moments.filter((moment) => kept.has(moment));
}

/*
  Each word goes to one moment: the last one that had started when it was
  said, counting a little lead-in. What comes before the first one leads up
  to it.
*/
export function addWords({ moments, words }: { moments: readonly RecordedMoment[]; words: readonly SpokenWord[] }): { moment: RecordedMoment; said?: string }[] {
  return moments.map((moment, index) => {
    const from = index === 0 ? 0 : moment.step.atMs - SAID_BEFORE_MS;
    const next = moments[index + 1];
    const until = Math.min(next === undefined ? Number.POSITIVE_INFINITY : next.step.atMs - SAID_BEFORE_MS, moment.step.atMs + SAID_AFTER_MS);
    const said = readTranscript(words.filter((word) => word.atMs >= from && word.atMs < until)).slice(0, MAX_SAID_LENGTH);
    return said === "" ? { moment } : { moment, said };
  });
}

/*
  Which moments get a picture: clicks first, then what was talked about,
  one per block.
*/
export function pickPictured({ said, limit }: { said: readonly { moment: RecordedMoment; said?: string }[]; limit: number }): number[] {
  const seen = new Set<string>();
  return said
    .map((entry, index) => ({ ...entry, index, rank: entry.moment.step.action === "click" ? 0 : entry.said === undefined ? 2 : 1 }))
    .sort((first, second) => first.rank - second.rank || first.index - second.index)
    .filter(({ moment }) => {
      const key = `${moment.step.documentId}/${moment.step.block?.id ?? ""}`;
      const isNew = !seen.has(key);
      seen.add(key);
      return isNew;
    })
    .slice(0, limit)
    .map(({ index }) => index)
    .sort((first, second) => first - second);
}
