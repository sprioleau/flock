/*
  Speech recognisers sometimes loop: a word list that boosts short phrases
  ("undo", "ignore that") can make Chrome's on-device model emit the same
  phrase dozens of times from one short command. No one means "undo" thirty
  times in a row, so a run of three or more identical phrases (one to four
  words long) is read as one.
*/

const MAX_PHRASE_WORDS = 4;
const MIN_REPEATS_TO_COLLAPSE = 3;

function normalize(word: string): string {
  return word.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "");
}

function phraseAt({ words, start, length }: { words: string[]; start: number; length: number }): string {
  return words
    .slice(start, start + length)
    .map(normalize)
    .join(" ");
}

export function collapseRepeatedPhrases(text: string): string {
  const words = text.trim().split(/\s+/).filter((word) => word.length > 0);
  if (words.length < MIN_REPEATS_TO_COLLAPSE) {
    return text;
  }
  const kept: string[] = [];
  let index = 0;
  let didCollapse = false;
  while (index < words.length) {
    let skipTo = -1;
    for (let length = 1; length <= MAX_PHRASE_WORDS; length += 1) {
      const phrase = phraseAt({ words, start: index, length });
      if (phrase.length === 0 || index + length * MIN_REPEATS_TO_COLLAPSE > words.length) {
        continue;
      }
      let repeats = 1;
      while (phraseAt({ words, start: index + repeats * length, length }) === phrase) {
        repeats += 1;
      }
      if (repeats >= MIN_REPEATS_TO_COLLAPSE) {
        kept.push(...words.slice(index, index + length));
        skipTo = index + repeats * length;
        break;
      }
    }
    if (skipTo === -1) {
      kept.push(words[index] ?? "");
      index += 1;
    } else {
      didCollapse = true;
      index = skipTo;
    }
  }
  return didCollapse ? kept.join(" ") : text;
}
