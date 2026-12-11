# Evidence: Compose editor with live preview, 9-point anchors and text tools

Checked on commit 5527696 against the dev Convex deployment, with the Patagonia demo brand and three of its text-free photos. Browser: headless Chromium at 1440 × 900 (screenshots at 2× scale). The "before" shots are from main at 2f40d6c.

## Before (main)

| File | Caption |
| --- | --- |
| `before-01-slider-drag-picture-unchanged.png` | Dragging Logo size to 52% changes only the number. The picture stays the same until Run. |
| `before-02-few-placement-options.png` | The headline can only go top, middle or bottom, and the logo only in 4 corners. There are no font, size, width or alignment controls. |
| `before-03-click-opens-plain-lightbox.png` | Clicking the image only opens a plain lightbox with no controls. |

## After

| File | Caption |
| --- | --- |
| `after-canoes-01-editor.png` | Canoes in the larger editor: Serif bold, left aligned, anchored top left over the dark hillside, size 5%, width 40%, line height 1.15. Black gradient at 45%, logo bottom right on the sand. |
| `after-canoes-02-preview-vs-baked.png` | Canoes: the live preview (left) and the image Apply made (right). Same three lines, same place, same logo. |
| `after-canoes-03-card.png` | Canoes after Apply: the card shows one live preview and the side panel shows the result. |
| `after-surf-01-editor.png` | Surf: Display bold, right aligned, anchored top right in the sky, size 6%, width 38%, line height 1.05. Black gradient at 30%, logo top left on the white spray. |
| `after-surf-02-preview-vs-baked.png` | Surf: preview and result break the headline the same way ("Winter / swell is here"). |
| `after-surf-03-card.png` | Surf after Apply. |
| `after-synchilla-01-editor.png` | Synchilla: Sans bold, left aligned, anchored middle left on the flat teal, size 4.5%, width 32%, line height 1.2. Black tint at 20%, logo top right. |
| `after-synchilla-02-preview-vs-baked.png` | Synchilla: preview and result match, with four lines clear of the fleece. |
| `after-synchilla-03-card.png` | Synchilla after Apply. |
| `after-library-readable-names.png` | All three results are in the image library as "Composed image · <headline>". |
| `demo-compose-editor-patagonia.mp4` | Demo (2 min 31 s): building the canoes and surf images in the larger editor, from wiring to Apply. |

## Results

| Check | Result | Detail |
| --- | --- | --- |
| Every control changes the live preview | Pass | Anchor, align, bold, font, color, size, width, line height, insets, overlay style, overlay color, strength, logo anchor and logo size |
| All 9 logo anchors | Pass | Logo centers at 14%, 50% and 86% across and 8%, 50% and 92% down, one per anchor |
| All 9 headline anchors | Pass | Headline block moves to each of the 9 positions |
| No logo | Pass | Hides the logo |
| Overlay style, color and strength | Pass | Each style (gradient, tint or none), each color (white or brand) and the strength slider change the preview |
| Apply with a gradient | Pass | Canoes and surf |
| Apply with a tint | Pass | Synchilla |
| Preview matches the result: Serif | Pass | Canoes, same line breaks and position |
| Preview matches the result: Display | Pass | Surf, same line breaks after the kerning fix in 5527696 |
| Preview matches the result: Sans | Pass | Synchilla, same line breaks and position |
| Results land in the image library with readable names | Pass | "Composed image · The Synchilla is back…", "· Winter swell is here", "· Built to be repaired…" |
| No console errors | Pass | None in any run |

## Fixed during testing

- 24f616e → fd3d06f: Apply failed with "The image didn't finish" whenever the overlay was Gradient or Tint, because the server's renderer got an empty background value. It now passes only the one that applies, with a regression test.
- fd3d06f → 5527696: with the Display font, the preview and the result broke the headline on different words, because the server lays out type without kerning. The preview now turns kerning off too.

## Note for review

- The library picker shortens long names from the middle ("Composed i… s back. Warm for every…"), which makes them hard to read. Cutting from the end would read better.
