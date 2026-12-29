/*
  Finds the words in a dictated sentence that point at something on the
  canvas: "this", "that section", "here", "the third one", "the one on the
  right", "the section with the blue background", "it".

  Pure text in, matches out. Which thing each match means is decided later
  (resolve-reference.ts), because that needs the pointer and the canvas.
  Every match carries a stable `key` built from where it starts and what it
  says, so a binding made while the words were spoken survives later
  re-renders of the same transcript.
*/

export const REFERENCE_COLOR_NAMES = [
  "red",
  "coral",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "navy",
  "purple",
  "pink",
  "black",
  "dark",
  "white",
  "cream",
] as const;

export type ReferenceColorName = (typeof REFERENCE_COLOR_NAMES)[number];

/*
  The level a phrase asks for. "this section" wants a section even when the
  pointer is over an image inside it; a bare "this" lets the pointer decide.
*/
export type ReferenceLevel = "draft" | "section" | "block";

export type ReferenceBlockKind = "image" | "button" | "heading" | "text";

export type LooksAttribute = "background" | "heading" | "button";

interface ReferenceMatchBase {
  key: string;
  start: number;
  end: number;
  text: string;
}

export type ReferenceMatch = ReferenceMatchBase &
  (
    | {
        kind: "pointer";
        word: "this" | "that" | "here";
        level: ReferenceLevel | null;
        blockKind: ReferenceBlockKind | null;
      }
    | { kind: "ordinal"; position: number | "last" | "middle" }
    | { kind: "side"; side: "left" | "right" }
    | {
        kind: "looks";
        color: ReferenceColorName;
        attribute: LooksAttribute;
        level: ReferenceLevel | null;
      }
    | { kind: "anaphora" }
  );

const COLOR_PATTERN = REFERENCE_COLOR_NAMES.join("|");

const ORDINAL_POSITIONS: Record<string, number> = {
  first: 0,
  "1st": 0,
  one: 0,
  "1": 0,
  second: 1,
  "2nd": 1,
  two: 1,
  "2": 1,
  third: 2,
  "3rd": 2,
  three: 2,
  "3": 2,
  fourth: 3,
  "4th": 3,
  four: 3,
  "4": 3,
  fifth: 4,
  "5th": 4,
  five: 4,
  "5": 4,
};

/*
  What people call things on the canvas. Product words ("draft") are the
  least likely: most say "email", and designers say "design", "frame" or
  "version". Voice mode is about what is on screen, so all of them mean a
  draft, and "section" means a section of an email (canvas groups are left
  out for now).
*/
const DRAFT_WORDS = "draft|email|e-mail|design|frame|version|variant|variation|mockup|mock-up";
const BLOCK_WORDS = "image|photo|picture|pic|graphic|heading|header|headline|title|button|cta|text|copy|paragraph";
const POINTABLE_WORDS = `one|section|block|${BLOCK_WORDS}|${DRAFT_WORDS}`;

function nounLevel(noun: string | undefined): ReferenceLevel | null {
  if (noun === undefined) {
    return null;
  }
  if (new RegExp(`^(${DRAFT_WORDS})$`).test(noun)) {
    return "draft";
  }
  if (/^(section|block)$/.test(noun)) {
    return "section";
  }
  if (new RegExp(`^(${BLOCK_WORDS})$`).test(noun)) {
    return "block";
  }
  return null;
}

function nounBlockKind(noun: string | undefined): ReferenceBlockKind | null {
  if (noun === undefined) {
    return null;
  }
  if (/^(image|photo|picture|pic|graphic)$/.test(noun)) {
    return "image";
  }
  if (/^(heading|header|headline|title)$/.test(noun)) {
    return "heading";
  }
  if (noun === "button" || noun === "cta") {
    return "button";
  }
  if (/^(text|copy|paragraph)$/.test(noun)) {
    return "text";
  }
  return null;
}

function looksAttribute(word: string): LooksAttribute {
  if (/^(heading|header|headline|title)$/.test(word)) {
    return "heading";
  }
  if (word === "button") {
    return "button";
  }
  return "background";
}

type MatchBody = Omit<ReferenceMatch, keyof ReferenceMatchBase>;

interface Pattern {
  regex: RegExp;
  read: (match: RegExpExecArray) => MatchBody | null;
}

const PATTERNS: Pattern[] = [
  /*
    "the section with the blue background", "the one with the green
    heading", "the email with the coral button".
  */
  {
    regex: new RegExp(
      `\\b(?:the\\s+)?(?:(section|block|one|${DRAFT_WORDS})\\s+)?with\\s+(?:the\\s+|a\\s+)?(${COLOR_PATTERN})(?:-?ish)?\\s+(background|heading|header|headline|title|button)\\b`,
      "gi",
    ),
    read: (match) => {
      const noun = match[1]?.toLowerCase();
      const attribute = looksAttribute(match[3].toLowerCase());
      return {
        kind: "looks",
        color: match[2].toLowerCase() as ReferenceColorName,
        attribute,
        level:
          noun === "one"
            ? attribute === "background"
              ? "section"
              : "draft"
            : (nounLevel(noun) ?? (attribute === "background" ? "section" : "block")),
      };
    },
  },
  /*
    "the blue one", "the greenish section", "the coral button".
  */
  {
    regex: new RegExp(
      `\\bthe\\s+(${COLOR_PATTERN})(?:-?ish)?\\s+(section|one|block|heading|header|headline|title|button|${DRAFT_WORDS})\\b`,
      "gi",
    ),
    read: (match) => {
      const noun = match[2].toLowerCase();
      const attribute = looksAttribute(noun);
      return {
        kind: "looks",
        color: match[1].toLowerCase() as ReferenceColorName,
        attribute,
        level: noun === "one" ? "section" : (nounLevel(noun) ?? "section"),
      };
    },
  },
  /*
    "the third one", "the first email", "the last draft", "the middle one".
  */
  {
    regex: new RegExp(
      `\\bthe\\s+(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th|last|middle)(?:\\s+(?:one|${DRAFT_WORDS}))?\\b`,
      "gi",
    ),
    read: (match) => {
      const word = match[1].toLowerCase();
      return {
        kind: "ordinal",
        position: word === "last" || word === "middle" ? word : ORDINAL_POSITIONS[word],
      };
    },
  },
  /*
    "draft two", "email 3".
  */
  {
    regex: new RegExp(`\\b(?:${DRAFT_WORDS})\\s+(one|two|three|four|five|[1-5])\\b`, "gi"),
    read: (match) => ({ kind: "ordinal", position: ORDINAL_POSITIONS[match[1].toLowerCase()] }),
  },
  /*
    "the one on the right", "the draft on the left".
  */
  {
    regex: new RegExp(`\\b(?:the\\s+)?(?:one|${DRAFT_WORDS})\\s+on\\s+the\\s+(right|left)\\b`, "gi"),
    read: (match) => ({ kind: "side", side: match[1].toLowerCase() as "left" | "right" }),
  },
  /*
    "the email my mouse is over", "the image I'm pointing at", "the one
    under my cursor": the pointer, said in so many words.
  */
  {
    regex:
      new RegExp(
        `\\b(?:the\\s+)?(${POINTABLE_WORDS})\\s+(?:that\\s+|which\\s+)?(?:(?:my|the)\\s+(?:mouse|cursor|pointer)(?:\\s+is|'s)?\\s+(?:over|on|hovering\\s+over|sitting\\s+on)|i(?:'m|\\s+am)\\s+(?:pointing\\s+at|pointing\\s+to|hovering\\s+over|on)|under\\s+(?:my|the)\\s+(?:mouse|cursor|pointer))\\b`,
        "gi",
      ),
    read: (match) => {
      const noun = match[1].toLowerCase();
      return {
        kind: "pointer",
        word: "this",
        level: nounLevel(noun),
        blockKind: nounBlockKind(noun),
      };
    },
  },
  /*
    "this", "this one", "that section", "this image", "here". A bare "that"
    is left alone: it is usually a conjunction ("make it so that…").
  */
  {
    regex:
      new RegExp(`\\b(this|that|here)(?:\\s+(${POINTABLE_WORDS}))?\\b`, "gi"),
    read: (match) => {
      const word = match[1].toLowerCase() as "this" | "that" | "here";
      const noun = match[2]?.toLowerCase();
      if (word === "that" && noun === undefined) {
        return null;
      }
      return {
        kind: "pointer",
        word,
        level: nounLevel(noun) ?? (word === "here" ? "section" : null),
        blockKind: nounBlockKind(noun),
      };
    },
  },
  {
    regex: /\bit\b/gi,
    read: () => ({ kind: "anaphora" }),
  },
];

/*
  Every reference in `text`, in reading order and never overlapping: where
  two patterns claim the same words, the one that starts first wins, then
  the longer one ("the section with the blue background" over "the blue").
  Matches before `fromIndex` are skipped, so text typed before dictation
  started is never read as a spoken reference.
*/
export function scanReferences({
  text,
  fromIndex = 0,
}: {
  text: string;
  fromIndex?: number;
}): ReferenceMatch[] {
  const found: ReferenceMatch[] = [];
  for (const pattern of PATTERNS) {
    pattern.regex.lastIndex = 0;
    let match = pattern.regex.exec(text);
    while (match !== null) {
      const body = pattern.read(match);
      if (body !== null && match.index >= fromIndex) {
        const matchedText = match[0];
        found.push({
          ...body,
          start: match.index,
          end: match.index + matchedText.length,
          text: matchedText,
          key: `${match.index}|${matchedText.toLowerCase()}`,
        } as ReferenceMatch);
      }
      match = pattern.regex.exec(text);
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
  const kept: ReferenceMatch[] = [];
  let coveredUntil = -1;
  for (const match of found) {
    if (match.start >= coveredUntil) {
      kept.push(match);
      coveredUntil = match.end;
    }
  }
  /*
    "It" only counts when something earlier in the sentence gives it a
    meaning; otherwise it is just a word ("make it pop").
  */
  return kept.filter(
    (match, index) => match.kind !== "anaphora" || kept.slice(0, index).some((m) => m.kind !== "anaphora"),
  );
}

/*
  Whether the words between two matches tie the second to the first as its
  scope: "the blue section FROM the third email", "the heading IN this one".
*/
export function isScopedBy({
  text,
  match,
  next,
}: {
  text: string;
  match: ReferenceMatch;
  next: ReferenceMatch | undefined;
}): boolean {
  if (next === undefined) {
    return false;
  }
  return /^\s*(from|in|of|on)\s+$/i.test(text.slice(match.end, next.start));
}
