<!-- claude-projects-attribution: {"github_login":"sprioleau"} -->
_Requested by **San'Quan** · [project thread](https://claude.ai/code/project/chan_01NyTAhEcgD8RirGnDnpQVY1?thread=cmsg_01NyTAhEcgD8RirGnDnpQVY13kHSPxMTSEs325SiaYiBA2)_

> Draft. Stacked on #93 (brand components), which is stacked on #71.

## What changes

Brands like Graza ship every module as an image slice: copy, photos and buttons baked into JPGs. Components lifted from those can't take new words. This PR rebuilds slices as live sections that look the same.

| Tool | What it does |
| --- | --- |
| `inspect_slices` (new, read-only) | Each slice at 600px with a measuring grid every 0.1 and the band color sampled from its edges |
| `rebuild_slices` (new) | Replaces one module's slices with one live section in one undoable step: band color, photos cut out with their rounding and frame, lettering kept as cut-out art, copy retyped in matching type and a real rimmed button |

- Photo pairs share one proportion (`aspect`) so new photos dropped in later line up.
- Cut-outs are stored in the person's image library, sourced to the slice.
- `analyze_campaigns` guide and the campaign skill: rebuild image-sliced modules before saving them as components.
- MCP 1.23.0 (minor: two new tools). No schema change.

## Before and after

<img src="https://github.com/sprioleau/flock/blob/pr-assets/pr-94/original-vs-rebuilt-top.png?raw=true" width="900" alt="An imported Graza reference beside its rebuilt live copy">

_Before (left): the imported Graza reference, all image slices with white gaps between them. After (right): the same email rebuilt with `rebuild_slices`: one yellow band, live typewriter copy, framed photo pair, rimmed pill and checker strip, all editable._

<img src="https://github.com/sprioleau/flock/blob/pr-assets/pr-94/canvas-references-and-v2-drafts.png?raw=true" width="900" alt="Canvas with the Graza references and the v2 drafts">

_The canvas: the six references, the earlier drafts from #93 and the two v2 drafts built from rebuilt components._

<details><summary>Full-length v2 drafts</summary>

<img src="https://github.com/sprioleau/flock/blob/pr-assets/pr-94/new-v2-product-launch-full.png?raw=true" width="420" alt="New v2 product launch, full length"> <img src="https://github.com/sprioleau/flock/blob/pr-assets/pr-94/new-v2-sale-full.png?raw=true" width="420" alt="New v2 sale, full length">

_New v2: product launch (left) and New v2: sale (right): yellow, lime and cream bands with new copy and Graza photos._
</details>

| | #93 components | After rebuild |
| --- | --- | --- |
| Live slots (text and buttons) | 1 | 13 |
| Image slots | 15 | 9 |

**Verdict:** the top half now reads as Graza. Still open: the social row imports as six tall slices, there is no new hand-lettering for a new campaign's hero, pills are not full width and have no hard shadow, and the kit has only five photos.

## Testing

- `tsc --noEmit` and `eslint` clean.
- New tests: `build-module.test.ts` (valid blocks, frames, shared proportion, type and button styling, refusals), `slice-image.test.ts` (band color from edges, grid preview size, cuts at full resolution), `tools-slices.test.ts` (one batch of removes plus one addSection, cuts stored at display size, refusals).
- MCP, slice, component and digest suites: 309 passed before the aspect commit; slice suites 15 passed after.
- Live run on dev Convex against the Graza canvas (screenshots above). The one tool error was an over-long component name, refused by validation as designed.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01SfQnYjUe4eKr3fQwWgvcZQ
