import { decodeTokens, encodeTokens } from "./count-tokens";

/*
  Where the tokens of a markup document go: block ids, URLs, the words a
  reader sees, the <email ...> theme line, and everything else (tag names,
  property names and values, inline styling).

  Counting each category on its own would ignore that BPE merges across
  boundaries, so the whole text is encoded once and each token is assigned to
  the category of the characters it covers. The categories always sum to the
  total.
*/

export const MARKUP_CATEGORIES = ["ids", "urls", "copy", "themeLine", "other"] as const;
export type MarkupCategory = (typeof MARKUP_CATEGORIES)[number];

export type MarkupBreakdown = Record<MarkupCategory, number>;

const URL_VALUE = /^https?:\/\//;
/*
  A level 2 asset handle (img:starbucks/logo.svg) stands for a URL.
*/
const HANDLE_VALUE = /^(?:img|url):/;

/*
  Label every character of the markup. A small quote-aware scanner rather
  than a regex over tags: attribute values may hold ">" or "<".
*/
export function labelMarkupCharacters(markup: string): MarkupCategory[] {
  const labels: MarkupCategory[] = Array.from({ length: markup.length }, () => "other");
  let index = 0;
  /*
    Level 2 opens with @style and @asset lines: the document's shared
    header, counted with the theme line. The prefix an @asset line declares
    is a URL. Level 1 markup has no such lines.
  */
  while (markup.startsWith("@", index)) {
    const lineEnd = markup.indexOf("\n", index);
    const end = lineEnd === -1 ? markup.length : lineEnd + 1;
    const urlStart = markup.startsWith("@asset ", index) ? markup.lastIndexOf(" ", end - 1) + 1 : end;
    for (let position = index; position < end; position += 1) {
      labels[position] = position >= urlStart && markup[position]!.trim() !== "" ? "urls" : "themeLine";
    }
    index = end;
  }
  let isThemeLinePending = markup.startsWith("<email", index);
  while (index < markup.length) {
    if (markup[index] !== "<") {
      /*
        Text between tags: the reader-visible words (whitespace between
        blocks is structure, not copy).
      */
      const start = index;
      while (index < markup.length && markup[index] !== "<") index += 1;
      for (let position = start; position < index; position += 1) {
        if (markup[position]!.trim() !== "") labels[position] = "copy";
      }
      continue;
    }
    const tagStart = index;
    let quote: string | null = null;
    index += 1;
    while (index < markup.length) {
      const character = markup[index]!;
      if (quote !== null) {
        if (character === quote) quote = null;
      } else if (character === '"' || character === "'") {
        quote = character;
      } else if (character === ">") {
        break;
      }
      index += 1;
    }
    const tagEnd = Math.min(index + 1, markup.length);
    index = tagEnd;
    if (isThemeLinePending) {
      isThemeLinePending = false;
      for (let position = tagStart; position < tagEnd; position += 1) labels[position] = "themeLine";
      continue;
    }
    labelTagAttributes({ markup, labels, tagStart, tagEnd });
  }
  return labels;
}

function labelTagAttributes({
  markup,
  labels,
  tagStart,
  tagEnd,
}: {
  markup: string;
  labels: MarkupCategory[];
  tagStart: number;
  tagEnd: number;
}): void {
  const tag = markup.slice(tagStart, tagEnd);
  const attribute = /\s([A-Za-z][\w-]*)=("[^"]*"|'[^']*'|[^\s>]+)/g;
  for (const match of tag.matchAll(attribute)) {
    const name = match[1]!;
    const value = match[2]!;
    const bareValue = value.replace(/^["']|["']$/g, "");
    const isId = name === "id";
    const isUrl = URL_VALUE.test(bareValue) || HANDLE_VALUE.test(bareValue);
    if (!isId && !isUrl) continue;
    const start = tagStart + match.index + 1;
    const end = tagStart + match.index + match[0].length;
    for (let position = start; position < end; position += 1) {
      labels[position] = isId ? "ids" : "urls";
    }
  }
}

export function breakDownMarkupTokens(markup: string): MarkupBreakdown {
  const labels = labelMarkupCharacters(markup);
  const tokens = encodeTokens(markup);
  const breakdown: MarkupBreakdown = { ids: 0, urls: 0, copy: 0, themeLine: 0, other: 0 };
  /*
    Characters are located by decoding growing prefixes. A prefix that ends
    inside a multi-byte character decodes with a trailing replacement
    character, which is trimmed so the offset stays on a character boundary.
  */
  let previousOffset = 0;
  for (let tokenIndex = 0; tokenIndex < tokens.length; tokenIndex += 1) {
    const offset = decodeTokens(tokens.slice(0, tokenIndex + 1)).replace(/\uFFFD+$/, "").length;
    /*
      The category of the token's last character; a token that completes no
      character (a partial multi-byte sequence) joins the previous category.
    */
    const category = labels[Math.min(Math.max(offset, previousOffset + 1), markup.length) - 1] ?? "other";
    breakdown[category] += 1;
    previousOffset = Math.max(offset, previousOffset);
  }
  return breakdown;
}
