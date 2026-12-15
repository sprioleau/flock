/*
  Which spelling of the markup a request uses. Level 1 is the default and
  is unchanged; level 2 (level2/view.ts) is opt-in through the
  FLOCK_MARKUP_LEVEL environment variable, read once per request so the
  view the model reads and the translator that reads its edits always agree.
*/
export const MARKUP_LEVELS = [1, 2] as const;

export type MarkupLevel = (typeof MARKUP_LEVELS)[number];

export const DEFAULT_MARKUP_LEVEL: MarkupLevel = 1;

/*
  "2" selects level 2; anything else (unset, empty, unknown) is level 1.
*/
export function parseMarkupLevel(value: string | undefined): MarkupLevel {
  return value?.trim() === "2" ? 2 : DEFAULT_MARKUP_LEVEL;
}
