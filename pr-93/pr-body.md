<!-- claude-projects-attribution: {"github_login":"sprioleau"} -->
_Requested by **San'Quan** · [project thread](https://claude.ai/code/project/chan_01NyTAhEcgD8RirGnDnpQVY1?thread=cmsg_01NyTAhEcgD8RirGnDnpQVY13kHSPxMTSEs325SiaYiBA2)_

> Draft. Stacked on #71 (style transfer). The tools work end to end; the result does not meet the bar yet for image-sliced brands like Graza (see the run below). The follow-up PR rebuilds slices as live sections.

## What changes

New emails for a brand are built from the modules its past emails repeat, not from Flock's stock sections.

| Step | Tool | What it does |
| --- | --- | --- |
| 1 | `analyze_campaigns` | Now lists the modules the campaigns repeat, with the draft and section ids of each copy |
| 2 | `save_brand_component` (new) | Lifts one module onto the brand kit; thin imported sections on one background merge into one section |
| 3 | `list_brand_components` (new) | Each component with its slots: text, buttons, links and photos, with the reference's content and length |
| 4 | `create_brand_draft` (new) | Fills the components for a new campaign on the reference canvas (or a new email); every slot must be filled, kept or removed so old copy never ships |

- Components are saved sections tied to a kit: `savedSections` gains optional `brandKitId` and `sourceDocumentId` plus a `by_brandKitId` index. **Needs `npx convex deploy` before merge.**
- Filled text keeps the reference's node type and run marks, so a slab headline stays a slab headline.
- MCP 1.22.0 (minor: three new tools), CHANGELOG, manifest and the campaign skill updated.

## Live run on dev Convex (Graza reference canvas)

Seven components saved from the six Graza references, then two new drafts built with `create_brand_draft` on the same canvas. No tool errors.

<img src="https://github.com/sprioleau/flock/blob/pr-assets/pr-93/canvas-references-and-new-drafts.png?raw=true" width="900" alt="Canvas with the six Graza references and the two new drafts">

_The six imported references (left) and the two new drafts, "New: product launch" and "New: sale" (right), on one canvas._

<img src="https://github.com/sprioleau/flock/blob/pr-assets/pr-93/reference-vs-new-top.png?raw=true" width="900" alt="A Graza reference next to the two new drafts">

_Before (left): a Graza reference. After (middle and right): the new drafts. The wordmark, checker strip and footer come from Graza's own components; the headlines, bands and buttons are still catalog sections because every Graza module is an image with its copy baked in._

<details><summary>Full-length new drafts</summary>

<img src="https://github.com/sprioleau/flock/blob/pr-assets/pr-93/new-product-launch-full.png?raw=true" width="420" alt="New product launch draft, full length"> <img src="https://github.com/sprioleau/flock/blob/pr-assets/pr-93/new-sale-full.png?raw=true" width="420" alt="New sale draft, full length">

_New: product launch (left) and New: sale (right)._
</details>

| Components saved | 7 |
| --- | --- |
| Slots | 16: 15 image slices, 1 live text, 0 live buttons |
| Recurring modules found | 4, all single slices |

**Verdict:** works, but not sendable for Graza yet. What is missing: the colored bands, framed photo pairs, hand-lettered headlines and rimmed pills all live inside slices. Next: rebuild slices as live sections (band color, cropped photos, live copy, styled pill) and generate the lettering as art; import the social row as one row.

## Testing

- `tsc --noEmit` and `eslint` clean.
- New tests: `brand-component.test.ts` (lift, merge, slots, fill, prune, refusals), `brand-components-backend.test.ts` (convex-test: owner-only save and list), `tools-components.test.ts` (save and create flows, all-or-nothing errors), recurring module tests in `campaign-digest.test.ts`.
- Full web suite: 4260 passed; the same 2 tests that fail on the base branch fail here (`generation.test.ts` reference image, `extract-page-budget.test.ts` step order).

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01SfQnYjUe4eKr3fQwWgvcZQ
