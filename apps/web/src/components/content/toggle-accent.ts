/*
  Put the selected words in the accent color, or take them out again. With
  nothing selected, the last word, which is where a headline usually lands.
*/
export function toggleAccent({ text, start, end }: { text: string; start: number; end: number }): string {
  let from = start;
  let to = end;
  if (from === to) {
    const trimmed = text.trimEnd();
    from = Math.max(trimmed.lastIndexOf(" "), trimmed.lastIndexOf("\n")) + 1;
    to = trimmed.length;
  }
  while (from < to && /[\s*]/.test(text[from]!)) {
    from += 1;
  }
  while (to > from && /[\s*]/.test(text[to - 1]!)) {
    to -= 1;
  }
  if (from === to) {
    return text;
  }
  const isAccent = (text.slice(0, from).match(/\*/g)?.length ?? 0) % 2 === 1;
  const inner = text.slice(from, to).replace(/\*/g, "");
  if (!isAccent) {
    return `${text.slice(0, from)}*${inner}*${text.slice(to)}`;
  }
  /*
    Inside an accent already: drop the pair around it.
  */
  const open = text.lastIndexOf("*", from - 1);
  const close = text.indexOf("*", to);
  const rest = close === -1 ? text.slice(to) : `${text.slice(to, close)}${text.slice(close + 1)}`;
  return `${text.slice(0, open)}${text.slice(open + 1, from)}${inner}${rest}`;
}
