/*
  Text-wide run styling for level 2 markup.

  Level 1 writes the inline <span fontSize=52px color=#ffffff> a composed
  text block wraps around every word, and the <b> around a bold eyebrow.
  Level 2 lifts the run styling onto the block tag as three text-wide
  attributes (fontSize, fontFamily, bold) and drops the span. When every run
  sets a size (or font), the size most runs share is lifted and the runs
  with another keep their span; bold is lifted only when every run is bold:

    level 1  <text textColor=#ffffff><h1><span fontSize=52px color=#ffffff>Hi</span></h1></text>
    level 2  <text textColor=#ffffff fontSize=52><h1>Hi</h1></text>

  A run color equal to the block's own textColor is lifted too (when every
  run sets a color), as a flag: writing textColor on the block then recolors
  those runs with it, so the words change color the way the attribute says
  they will.

  Lifting is only ever done when putting the lifted styling back
  (applyTextRunStyle) rebuilds the stored rich text exactly. That check runs
  on every block, so a block whose runs cannot be lifted losslessly is simply
  shown with its spans, as at level 1.
*/

export interface TextRunStyle {
  /*
    "52px"-style size every text run carries.
  */
  fontSize?: string;
  fontFamily?: string;
  isBold?: boolean;
  /*
    Every run carries color equal to the block's textColor.
  */
  isColorFollowingBlock?: boolean;
  /*
    The stored textColor the runs follow (recorded by the view, because
    the view may omit textColor as a theme default).
  */
  followedColor?: string;
}

interface MarkLike {
  type: string;
  attrs?: Record<string, unknown>;
}

interface RunLike {
  type: string;
  text?: string;
  marks?: MarkLike[];
}

interface NodeLike {
  type: string;
  attrs?: Record<string, unknown>;
  content?: RunLike[];
}

export interface TextDocLike {
  type?: string;
  content?: NodeLike[];
}

const FORMATTING_MARKS: ReadonlySet<string> = new Set(["bold", "italic", "underline", "strike"]);

function getTextRuns(doc: TextDocLike): RunLike[] {
  return (doc.content ?? []).flatMap((node) => (node.content ?? []).filter((run) => run.type === "text"));
}

function getTextStyleAttrs(run: RunLike): Record<string, unknown> | undefined {
  return run.marks?.find((mark) => mark.type === "textStyle")?.attrs;
}

export function getIsTextRunStyleEmpty(style: TextRunStyle): boolean {
  return (
    style.fontSize === undefined &&
    style.fontFamily === undefined &&
    style.isBold !== true &&
    style.isColorFollowingBlock !== true
  );
}

/*
  Order-insensitive structural equality for plain JSON values.
*/
export function getIsJsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((value, index) => getIsJsonEqual(value, other[index]));
  }
  const aEntries = Object.entries(a).filter(([, value]) => value !== undefined);
  const bEntries = Object.entries(b).filter(([, value]) => value !== undefined);
  if (aEntries.length !== bEntries.length) return false;
  const bRecord = b as Record<string, unknown>;
  return aEntries.every(([key, value]) => getIsJsonEqual(value, bRecord[key]));
}

function mapRuns({ doc, mapRun }: { doc: TextDocLike; mapRun: (run: RunLike) => RunLike }): TextDocLike {
  return {
    ...doc,
    content: (doc.content ?? []).map((node) =>
      node.content === undefined
        ? node
        : { ...node, content: node.content.map((run) => (run.type === "text" ? mapRun(run) : run)) },
    ),
  };
}

function withMarks({ run, marks }: { run: RunLike; marks: MarkLike[] }): RunLike {
  const { marks: _previous, ...rest } = run;
  return marks.length === 0 ? rest : { ...rest, marks };
}

/*
  Remove the lifted styling from the runs that carry exactly it.
*/
function stripTextRunStyle({
  doc,
  style,
  blockTextColor,
}: {
  doc: TextDocLike;
  style: TextRunStyle;
  blockTextColor: string | undefined;
}): TextDocLike {
  return mapRuns({
    doc,
    mapRun: (run) => {
      const marks = (run.marks ?? []).flatMap((mark): MarkLike[] => {
        if (mark.type === "bold" && style.isBold === true) return [];
        if (mark.type !== "textStyle") return [mark];
        const attrs = { ...(mark.attrs ?? {}) };
        if (style.fontSize !== undefined && attrs.fontSize === style.fontSize) delete attrs.fontSize;
        if (style.fontFamily !== undefined && attrs.fontFamily === style.fontFamily) delete attrs.fontFamily;
        if (style.isColorFollowingBlock === true && attrs.color === blockTextColor) delete attrs.color;
        return Object.keys(attrs).length === 0 ? [] : [{ ...mark, attrs }];
      });
      return withMarks({ run, marks });
    },
  });
}

/*
  Put text-wide styling back on every text run. A run's own span values win
  over the text-wide ones; a missing bold mark goes first, a missing span
  goes after the formatting marks and before any link or highlight (the
  order the composer writes them in).
*/
export function applyTextRunStyle({
  doc,
  style,
  blockTextColor,
}: {
  doc: TextDocLike;
  style: TextRunStyle;
  blockTextColor: string | undefined;
}): TextDocLike {
  const liftedAttrs: Record<string, unknown> = {};
  if (style.fontFamily !== undefined) liftedAttrs.fontFamily = style.fontFamily;
  if (style.isColorFollowingBlock === true && blockTextColor !== undefined) liftedAttrs.color = blockTextColor;
  if (style.fontSize !== undefined) liftedAttrs.fontSize = style.fontSize;
  const hasLiftedAttrs = Object.keys(liftedAttrs).length > 0;
  if (!hasLiftedAttrs && style.isBold !== true) return doc;
  return mapRuns({
    doc,
    mapRun: (run) => {
      let marks = [...(run.marks ?? [])];
      if (style.isBold === true && !marks.some((mark) => mark.type === "bold")) {
        marks = [{ type: "bold" }, ...marks];
      }
      if (hasLiftedAttrs) {
        const spanIndex = marks.findIndex((mark) => mark.type === "textStyle");
        if (spanIndex === -1) {
          const insertAt = marks.filter((mark) => FORMATTING_MARKS.has(mark.type)).length;
          const firstOther = marks.findIndex((mark) => !FORMATTING_MARKS.has(mark.type));
          const position = firstOther === -1 ? marks.length : Math.min(insertAt, firstOther);
          marks.splice(position, 0, { type: "textStyle", attrs: { ...liftedAttrs } });
        } else {
          const span = marks[spanIndex]!;
          marks[spanIndex] = { ...span, attrs: { ...liftedAttrs, ...(span.attrs ?? {}) } };
        }
      }
      return withMarks({ run, marks });
    },
  });
}

/*
  The styling every run shares, if lifting it round-trips exactly; and the
  rich text with it removed.
*/
export function liftTextRunStyle({
  doc,
  blockTextColor,
}: {
  doc: TextDocLike;
  blockTextColor: string | undefined;
}): { style: TextRunStyle; doc: TextDocLike } {
  const runs = getTextRuns(doc);
  if (runs.length === 0) return { style: {}, doc };
  /*
    When every run sets the attribute, the value most runs share (the
    others keep theirs as spans).
  */
  const shared = (name: string): unknown => {
    const values = runs.map((run) => getTextStyleAttrs(run)?.[name]);
    if (values.some((value) => value === undefined)) return undefined;
    const counts = new Map<unknown, number>();
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    let best: unknown;
    let bestCount = 0;
    for (const [value, valueCount] of counts) {
      if (valueCount > bestCount) {
        best = value;
        bestCount = valueCount;
      }
    }
    return best;
  };
  const hasColorEverywhere = runs.every((run) => getTextStyleAttrs(run)?.color !== undefined);
  const candidate: TextRunStyle = {};
  const fontSize = shared("fontSize");
  const fontFamily = shared("fontFamily");

  if (typeof fontSize === "string" && /^\d+px$/.test(fontSize)) candidate.fontSize = fontSize;
  if (typeof fontFamily === "string") candidate.fontFamily = fontFamily;
  if (
    hasColorEverywhere &&
    blockTextColor !== undefined &&
    runs.some((run) => getTextStyleAttrs(run)?.color === blockTextColor)
  ) {
    candidate.isColorFollowingBlock = true;
  }
  if (runs.every((run) => run.marks?.some((mark) => mark.type === "bold") === true)) candidate.isBold = true;

  /*
    Try the full lift, then each part alone dropped, so one awkward mark
    does not cost the whole block its savings.
  */
  const attempts: TextRunStyle[] = [candidate];
  for (const key of Object.keys(candidate) as (keyof TextRunStyle)[]) {
    const { [key]: _dropped, ...rest } = candidate;
    attempts.push(rest);
  }
  for (const attempt of attempts) {
    if (getIsTextRunStyleEmpty(attempt)) continue;
    const stripped = stripTextRunStyle({ doc, style: attempt, blockTextColor });
    const rebuilt = applyTextRunStyle({ doc: stripped, style: attempt, blockTextColor });
    if (getIsJsonEqual(rebuilt, doc)) return { style: attempt, doc: stripped };
  }
  return { style: {}, doc };
}
