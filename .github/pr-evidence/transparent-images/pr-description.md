<!-- claude-projects-attribution: {"github_login":"sprioleau"} -->
_Requested by **San'Quan** · [project thread](https://claude.ai/code/project/chan_01NyTAhEcgD8RirGnDnpQVY1?thread=cmsg_01NyTAhEcgD8RirGnDnpQVY1AJFsD4zJX7QJy2KoMKc8QB)_

## What this does

Flock's image model (FLUX.2 klein 4B on Cloudflare Workers AI) can't output transparency, so this adds two best-effort ways to get a transparent PNG in the image block panel:

- **Remove background**: a new labeled button under Crop, Grid and Generate. A photo on a plain backdrop (most product shots sit on white) is keyed out as it is. That's free and leaves the product untouched. A busy photo asks before it spends 3 credits, then the model redraws the subject on a solid key color and Sharp removes that color.
- **Transparent background** switch in the Generate card: the prompt asks for the subject on chroma green (or magenta when the prompt sounds green), then Sharp keys it out.

Both show a disclaimer that the result is best effort. Cutouts preview on the canvas and save only on Apply, the same as generated images.

## How the keyer works (`lib/images/background-removal.ts`)

1. It reads the real backdrop color from the border, because the model never paints the exact hex (it returned #0DE20F when asked for #00FF00).
2. It builds a soft matte. On a key color it measures key dominance, so lighter or shaded backdrop still keys out. On a plain backdrop it measures color distance.
3. It keeps only background connected to the border, plus big enclosed pockets (the gap between a shoe's laces and collar).
4. It un-mixes the backdrop from edge pixels and despills, so edges carry no colored halo.

On five real FLUX product shots it beat BiRefNet AI removal (the model behind Cloudflare Images and Bria's remover), which left a 1 to 2px colored rim:

<img alt="Chroma key vs AI removal" src="https://github.com/sprioleau/flock/blob/d5ce7af5ec39dd45ca1a3f70e71cd44d6fc1b2ca/.github/pr-evidence/transparent-images/research-cutout-comparison.png?raw=true" width="900">

_Columns: generated image, Sharp chroma key (this PR), BiRefNet AI removal, AI matte plus key cleanup. Top: on a checkerboard. Bottom: edge zoom on navy. Glass is weak for every method because the backdrop shows through it._

## Before and after

**Tools row.** Before: Crop, Grid and Generate. After: the same row, with Remove background on its own labeled line.

<img alt="Before: tools row" src="https://github.com/sprioleau/flock/blob/d5ce7af5ec39dd45ca1a3f70e71cd44d6fc1b2ca/.github/pr-evidence/transparent-images/before-01-tools-row-light.png?raw=true" width="420"> <img alt="After: tools row" src="https://github.com/sprioleau/flock/blob/d5ce7af5ec39dd45ca1a3f70e71cd44d6fc1b2ca/.github/pr-evidence/transparent-images/after-01-tools-row-light.png?raw=true" width="420">

**Remove background on a product shot on white.** It is keyed for free and shown on a checkerboard, previewed on the canvas, then applied.

<img alt="Cutout result in panel" src="https://github.com/sprioleau/flock/blob/d5ce7af5ec39dd45ca1a3f70e71cd44d6fc1b2ca/.github/pr-evidence/transparent-images/after-03-cutout-result-panel-light.png?raw=true" width="300"> <img alt="Cutout previewing on canvas" src="https://github.com/sprioleau/flock/blob/d5ce7af5ec39dd45ca1a3f70e71cd44d6fc1b2ca/.github/pr-evidence/transparent-images/after-04-cutout-preview-canvas-light.png?raw=true" width="560">

<img alt="After Apply, dark theme" src="https://github.com/sprioleau/flock/blob/d5ce7af5ec39dd45ca1a3f70e71cd44d6fc1b2ca/.github/pr-evidence/transparent-images/after-05-cutout-applied-canvas-dark.png?raw=true" width="560">

**A busy photo asks before spending credits.** Then the redraw result says to compare details.

<img alt="Redraw confirm" src="https://github.com/sprioleau/flock/blob/d5ce7af5ec39dd45ca1a3f70e71cd44d6fc1b2ca/.github/pr-evidence/transparent-images/after-06-busy-photo-redraw-confirm-light.png?raw=true" width="300"> <img alt="Redraw result" src="https://github.com/sprioleau/flock/blob/d5ce7af5ec39dd45ca1a3f70e71cd44d6fc1b2ca/.github/pr-evidence/transparent-images/after-07-redraw-result-panel-dark.png?raw=true" width="300">

**Generate card.** Before: no transparency option. After: the switch with its disclaimer, and a transparent result over the section's lavender background (mock run).

<img alt="Before: Generate card" src="https://github.com/sprioleau/flock/blob/d5ce7af5ec39dd45ca1a3f70e71cd44d6fc1b2ca/.github/pr-evidence/transparent-images/before-02-generate-card-light.png?raw=true" width="300"> <img alt="After: switch on" src="https://github.com/sprioleau/flock/blob/d5ce7af5ec39dd45ca1a3f70e71cd44d6fc1b2ca/.github/pr-evidence/transparent-images/after-10-generate-card-switch-on-light.png?raw=true" width="300">

<img alt="Transparent result in panel" src="https://github.com/sprioleau/flock/blob/d5ce7af5ec39dd45ca1a3f70e71cd44d6fc1b2ca/.github/pr-evidence/transparent-images/after-11-generate-transparent-result-dark.png?raw=true" width="300"> <img alt="Transparent PNG on canvas" src="https://github.com/sprioleau/flock/blob/d5ce7af5ec39dd45ca1a3f70e71cd44d6fc1b2ca/.github/pr-evidence/transparent-images/after-12-generate-transparent-canvas-light.png?raw=true" width="560">

Every screenshot exists in light and dark under `.github/pr-evidence/transparent-images/` (captions in its README).

## Demo

This 40-second run covers opening and closing each card, the free cutout, Discard, Apply, Undo, the Redraw confirm, Cancel, Redraw and a transparent Generate:

VIDEO_UPLOAD_LINE

<details><summary>GIF preview and full-quality file</summary>

<img alt="Demo" src="https://github.com/sprioleau/flock/blob/d5ce7af5ec39dd45ca1a3f70e71cd44d6fc1b2ca/.github/pr-evidence/transparent-images/demo-remove-background-and-transparent-generate.gif?raw=true" width="900">

Full-quality file: [demo-remove-background-and-transparent-generate.mp4](https://github.com/sprioleau/flock/blob/d5ce7af5ec39dd45ca1a3f70e71cd44d6fc1b2ca/.github/pr-evidence/transparent-images/demo-remove-background-and-transparent-generate.mp4?raw=true)

</details>

## Testing

- **Unit tests (vitest):** 2,114 pass. The new suites are `background-removal.test.ts` (key color choice, backdrop reading, green and magenta keys, white backdrop, enclosed pocket, no green spill, detail kept, empty cut) and `remove-background/removal.test.ts` (free key on white, busy photo sent to redraw, unreadable bytes, local-host refusal, size limit, aspect ratio, request schema), plus transparent-run cases in `generation.test.ts` and a mock-color regression test.
- **Failing before this branch:** `generation.test.ts › refuses a reference image that can't be read` and `extract-page-budget.test.ts › fires the six steps strictly in order` fail on `main` too.
- **Lint:** 0 errors. **tsc --noEmit:** passes.
- **Browser (Playwright, Chromium, light and dark):** a script with assertions drove every control. Only one tool card opens at a time. Tool buttons lock while results wait. The kettle on white cuts out free with no redraw prompt. Discard keeps the src. Apply sets a new https src. Undo restores it. The latte on wood goes through the Redraw confirm, Cancel and Redraw. The switch shows and hides its disclaimer, and Generate sends `background: "transparent"`. Generate and redraw used the `x-flock-mock` header, and plain-backdrop removal ran for real.
- **Fixed during the browser pass:** a fourth icon button squeezed Generate's label (6417213), and the mock mug's color could land on the key color (6d0ba4c).

## Known limits

- Glass and see-through subjects take on the backdrop color.
- Soft contact shadows the model adds are kept.
- A thin grey-green fringe can remain on saturated subjects. It showed on the mock mug but not on the real product shots.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01SfQnYggzNi4V34Yzywiab3
