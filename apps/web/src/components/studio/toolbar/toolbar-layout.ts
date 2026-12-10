/*
  PRIORITY OVERFLOW for the studio toolbar.

  The toolbar used to rely on overflow-hidden as its narrow-width backstop,
  which meant that with the chat panel open at 1024 the Brand menu and the
  avatars silently vanished and History was shaved off at the rail. Nothing
  may be clipped now: as the toolbar's own width shrinks, controls step down
  in a fixed order and the ones that no longer fit move into the More menu.

  Order of retreat, least important first:
    1. the Brand trigger drops its theme-name suffix ("Brand · Midnight")
    2. the facepile shows fewer whole avatars and a +N chip for the rest
    3. History folds into More (owner: History is deprioritized), and the
       Brand trigger drops its word to just the swatch (its tooltip and
       accessible name still say Brand)
    4. the people here fold into More
    5. Brand folds into More
    6. the toolbar turns compact: the previous and next draft arrows step
       aside so the draft name keeps its room, and the Agents button drops
       its word (the More menu then also lists Agents)

  The Agents button itself NEVER folds: it carries the pending count and
  it is where the agents' cursors fly to hand in a suggestion.

  Driven by the TOOLBAR's width (measured), not the viewport, because the
  chat panel and the right rail take a variable share of the window.
*/

export type ToolbarOverflowItem = "brand" | "presence" | "history";

export interface ToolbarLayout {
  isBrandSuffixShown: boolean;
  isBrandLabelShown: boolean;
  /*
    The Agents button's word beside its bot icon.
  */
  isAgentsLabelShown: boolean;
  isCompact: boolean;
  maxVisibleAvatars: number;
  /*
    In More-menu order (Brand, History, people), whatever order they folded
    in.
  */
  foldedItems: ToolbarOverflowItem[];
}

const COMPACT_BELOW_PX = 440;

/*
  Below each width the item leaves the toolbar for the More menu. Tuned
  against the real toolbar at 1440, 1280 and 1024 with chat open and closed.
*/
const FOLD_BELOW_PX: Record<ToolbarOverflowItem, number> = {
  history: 720,
  presence: 680,
  brand: 600,
};

const MORE_MENU_ORDER: ToolbarOverflowItem[] = ["brand", "history", "presence"];

const BRAND_SUFFIX_MIN_PX = 880;
const BRAND_LABEL_MIN_PX = 720;

/*
  Whole avatars the facepile may show before the rest collapse into +N.
*/
const AVATAR_STEPS: Array<{ minPx: number; maxVisibleAvatars: number }> = [
  { minPx: 1000, maxVisibleAvatars: 5 },
  { minPx: 780, maxVisibleAvatars: 4 },
  { minPx: 720, maxVisibleAvatars: 3 },
  { minPx: 0, maxVisibleAvatars: 2 },
];

/*
  `null` is "not measured yet" (the server render and the first client
  render): lay out as wide, and the layout effect that measures corrects it
  before the first paint.
*/
export function planToolbarLayout(widthPx: number | null): ToolbarLayout {
  const width = widthPx ?? Number.POSITIVE_INFINITY;
  const step = AVATAR_STEPS.find((candidate) => width >= candidate.minPx);
  return {
    isBrandSuffixShown: width >= BRAND_SUFFIX_MIN_PX,
    isBrandLabelShown: width >= BRAND_LABEL_MIN_PX,
    isAgentsLabelShown: width >= COMPACT_BELOW_PX,
    isCompact: width < COMPACT_BELOW_PX,
    maxVisibleAvatars: step?.maxVisibleAvatars ?? 2,
    foldedItems: MORE_MENU_ORDER.filter((item) => width < FOLD_BELOW_PX[item]),
  };
}
