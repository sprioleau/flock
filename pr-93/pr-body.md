<!-- claude-projects-attribution: {"github_login":"sprioleau"} -->
_Requested by **San'Quan** · [project thread](https://claude.ai/code/project/chan_01NyTAhEcgD8RirGnDnpQVY1?thread=cmsg_01NyTAhEcgD8RirGnDnpQVY13kHSPxMTSEs325SiaYiBA2)_

> Draft. Stacked on #71 (style transfer). Screenshots of a new Graza email built from Graza's own modules, side by side with the six references, are added after the run on dev Convex.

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

## Testing

- `tsc --noEmit` and `eslint` clean.
- New tests: `brand-component.test.ts` (lift, merge, slots, fill, prune, refusals), `brand-components-backend.test.ts` (convex-test: owner-only save and list), `tools-components.test.ts` (save and create flows, all-or-nothing errors), recurring module tests in `campaign-digest.test.ts`.
- Full web suite: 4260 passed; the same 2 tests that fail on the base branch fail here (`generation.test.ts` reference image, `extract-page-budget.test.ts` step order).

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01SfQnYjUe4eKr3fQwWgvcZQ
