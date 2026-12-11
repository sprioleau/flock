# Evidence: live Compose preview and the larger placement editor

Shots 01 to 11 and the demo were checked on commit d496c24, and shots 12 to 14 on c14cfde, all against the dev Convex deployment, with the Patagonia demo brand. Browser: headless Chromium at 1280 × 800 (shots at 2× scale).

## Before (main at 2f40d6c)

| File | Caption |
| --- | --- |
| `before-01-slider-drag-image-unchanged.png` | Before: dragging Logo size to 52% changes only the number. The picture stays the same until Run. |
| `before-02-click-opens-plain-lightbox.png` | Before: clicking the Compose image only opens a plain lightbox with no controls. |

## After

| File | Caption |
| --- | --- |
| `after-01-live-preview-before-run.png` | A photo, a logo image, the brand and a headline are wired in. The live preview shows on the card before any run, with "Apply and add to library" under it. |
| `after-02-logo-size-mid-drag.png` | Mid-drag on Logo size (mouse still held down): the logo in the preview has already grown. |
| `after-03-inset-mid-drag.png` | Mid-drag on Inset Y: the logo moves while dragging. |
| `after-04-corner-and-headline-changed.png` | Corner set to Bottom right, headline moved to Top and colored Black: every change shows at once. |
| `after-05-side-panel-preview-mid-drag.png` | The side panel preview follows the same drag on the card. |
| `after-06-after-apply-node.png` | On d496c24: after "Apply and add to library" the baked image appeared on the card under the preview (changed in c14cfde; see after-12). |
| `after-06b-preview-vs-baked-side-by-side.png` | Left: the live preview. Right: the baked image from the same settings. Logo size and position and the headline's place, size and scrim match. |
| `after-07-editor-dialog.png` | Clicking the preview opens "Place the logo and headline": a large preview with Logo (corner, size, inset X and Y) and Headline (position, color) controls. |
| `after-08-editor-dialog-changed.png` | Size dragged down in the dialog: the large preview updates live. |
| `after-09-dialog-apply-result.png` | After Apply in the dialog: it closes, the node's settings are saved and a new baked image is on the card. |
| `after-10-image-in-library.png` | The applied image is listed in the image library ("Pick from library", Library section). |
| `after-11-brand-logo-fallback-preview.png` | The logo image node is removed with Brand still wired: the preview uses the brand kit's logo. |
| `after-12-card-after-apply-one-picture.png` | On c14cfde: after Apply the card shows only the live preview, not a second stacked copy. |
| `after-13-panel-last-applied.png` | On c14cfde: the side panel shows the live preview and keeps the baked image under "Last applied". |
| `after-14-library-readable-name.png` | On c14cfde: the library lists the result as "Composed image · Winter sale: 20% off…" instead of "Generatedimage". |
| `demo-live-preview-and-dialog-apply.mp4` | Demo (2 min 10 s): wiring, live slider drags on the card and in the panel, corner and headline changes, Apply, the dialog with Cancel and Apply, the library and the brand fallback. |

## Results

| Check | Result | Detail |
| --- | --- | --- |
| a. Live preview before any run | Pass | Preview shown, no baked image yet; it uses the wired logo image |
| a. Logo size drag is live | Pass | Logo width 28 → 49 → 68 px across two points with the mouse held down |
| a. Inset X and Y drags are live | Pass | Logo x 509 → 514 → 520 and y 271 → 274 → 278 while dragging |
| a. Corner and headline changes are instant | Pass | Visible within 250 ms; headline moved up 43 px and turned from white to black |
| a. Side panel preview is live | Pass | Panel logo 172 → 77 px wide during a drag on the card |
| b. Preview matches the baked result | Pass | See after-06b: no visible mismatch at this size |
| c. Dialog opens with every control | Pass | 3 sliders and 3 dropdowns; changes are live in the large preview |
| c. Cancel discards the draft | Pass | Node Logo size stayed 22% |
| c. Apply saves, closes, runs and adds to the library | Pass | Dialog closed, size 22% → 13%, new image on the node and in the Library list |
| d. Brand logo fallback in the preview | Pass | Preview logo switches to the brand kit logo |
| e. No console errors | Pass | None in the screenshot run. The video run logged one Chrome notice about a blocked "leave page" prompt, raised as the browser closed. |
| Recheck: card shows one picture after Apply (c14cfde) | Pass | Card has the live preview and no baked copy; the panel shows it under "Last applied" |
| Recheck: readable library name (c14cfde) | Pass | "Composed image · Winter sale: 20% off every jacket th…" |

## Review notes fixed in c14cfde

- Compose results were listed in the library as "Generatedimage". They now get "Composed image · <headline or label>".
- After Apply the card stacked the live preview over an identical baked image. The card now shows one picture, and the panel keeps the baked image under "Last applied".
