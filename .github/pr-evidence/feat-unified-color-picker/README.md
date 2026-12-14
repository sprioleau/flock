# Unified color picker: PR evidence

Captured in headless Chromium against local dev servers (main and this branch) on the same anonymous workspace, with the Flock starter brand kit plus four accent colors added through the brand page (7 colors in all). Desktop at 1440x900, light and dark (`-dark`).

| File | What it shows |
| --- | --- |
| `before-section-inner-background-popover.png` / `-dark` | Main: the Section Inner background popover. Picker, hex/RGB (RGB values clipped at 240px wide), then a bare "Brand colors" row of unlabeled chips. |
| `after-section-inner-background-popover.png` / `-dark` | Branch: same field. Picker first, then "In this email" (8 colors the draft uses, current one ringed); the picker square and hue bar span the full popover width and "Brand" (3 named core colors) with "All brand colors (7)". RGB no longer clipped. |
| `before-section-inner-background-full.png` / `after-section-inner-background-full.png` | The same popovers in context with the canvas and property panel. |
| `after-column-background-transparent.png` / `-dark` | Branch: a Column Background after picking Transparent. Field reads Transparent, swatch is a checkerboard and the checkerboard chip leads "In this email". |
| `before-text-bubble-color-popover.png` / `-dark` | Main: the text bubble menu color popover. Text tab is only the 10 basics. |
| `after-text-bubble-color-popover.png` / `-dark` | Branch: Text tab shows "In this email" and "Brand" above "Basics", all visible without scrolling. |
| `before-brand-kit-color-rows.png` / `-dark` | Main: brand page color rows with the native color input. |
| `after-brand-kit-color-rows.png` / `-dark` | Branch: the same rows; the well is now Flock's picker trigger. |
| `after-brand-kit-color-popover.png` / `-dark` | Branch: the brand kit well opens the picker alone (no email or brand rows). |
| `after-text-color-spacing-comparison.png` | Text color popover spacing pass: before (left), after light and dark. Basics use the same 24px chips 6px apart as In this email, and the sections sit 16px apart. |
| `after-property-popover-all-brand-colors.png` | Property panel popover with All brand colors open: swatch rows fill the width (7 a row at about 33px in the 288px popover) and wrap. |
| `after-demo-color-picker.mp4` | 60 s walkthrough of every check below. |
| `after-browser-checks.json` | Raw results of the scripted browser checks (18 of 18 pass). |

## Browser checks (branch)

| Check | Result |
| --- | --- |
| Popover shows In this email and Brand rows | Pass |
| In this email shows at most 8 colors | Pass (8) |
| Email chip sets Inner background and the canvas section repaints | Pass |
| Brand chip applies its color and the canvas repaints | Pass |
| All brand colors lists the extra colors and one applies | Pass |
| Dragging the picker square repaints the canvas mid-drag | Pass |
| One undo reverts the whole drag | Pass |
| Arrow keys move between chips and Enter applies | Pass |
| Column Background: Transparent clears it, field reads Transparent, swatch is a checkerboard, canvas shows what is behind | Pass |
| Text bubble Text tab applies an email color to the selected text | Pass |
| Brand kit editor drag saves the new hex (survives reload) | Pass |

## Fix found while testing

The text bubble color popover kept the shared 260px height cap, so with the new rows the "Basics" grid sat below the fold and needed scrolling inside a small popover. The color popover now gets its own `flock-color-popover` class with a 420px cap: everything shows with "All brand colors" closed and it still scrolls once that list opens.
