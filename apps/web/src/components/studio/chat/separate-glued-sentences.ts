/*
  Repairs assistant prose whose steps were glued together without a space,
  e.g. "Updating the selected block.Done.". Turns saved before 2b53d34
  joined each step's text bare, and the server only keeps that joined
  string, so those turns still arrive as one glued text part. Splitting at
  render time fixes every turn already stored, not only new ones.

  A break goes where sentence-ending punctuation that follows a lowercase
  letter, digit or closing quote/bracket runs straight into a capitalised
  word. Code spans and fenced blocks are left alone, so identifiers such as
  `React.Component` are never split.
*/
const GLUED_SENTENCE_PATTERN = /([a-z0-9)\]"'’”][.!?])(?=[A-Z][a-z])/g;
const CODE_PATTERN = /(```[\s\S]*?```|`[^`\n]*`)/;

export function separateGluedSentences(text: string): string {
  return text
    .split(CODE_PATTERN)
    .map((segment, index) =>
      index % 2 === 1 ? segment : segment.replace(GLUED_SENTENCE_PATTERN, "$1\n\n"),
    )
    .join("");
}
