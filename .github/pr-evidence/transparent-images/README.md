# Remove background and Transparent background: evidence

Captured with Playwright (Chromium, 1440x900 at 2x) against `next dev` on this branch. Generate and redraw runs went through the deterministic mock (`x-flock-mock: 1`); plain-backdrop removal ran for real. Every file exists in `-light` and `-dark`.

| File | Caption |
| --- | --- |
| before-01-tools-row | Before (main): Crop, Grid and Generate in one row |
| before-02-generate-card | Before (main): the Generate card has no transparency option |
| after-01-tools-row | After: main's row unchanged, Remove background on its own labeled line under it |
| after-02-remove-background-card | Remove background card with its best-effort disclaimer |
| after-03-cutout-result-panel | Fellow kettle on white keyed out for free, shown on a checkerboard |
| after-04-cutout-preview-canvas | The cutout previewing on the canvas before Apply |
| after-05-cutout-applied-canvas | After Apply: the block's src is a new https URL |
| after-06-busy-photo-redraw-confirm | A latte on wood is too busy to key, so it asks before spending 3 credits |
| after-07-redraw-result-panel | Redraw result (mock) with the "compare details" note |
| after-10-generate-card-switch-on | Transparent background switch on, with its disclaimer |
| after-11-generate-transparent-result | Transparent Generate result (mock) on a checkerboard |
| after-12-generate-transparent-canvas | The transparent PNG previewing over the section's lavender background |
| demo-remove-background-and-transparent-generate.mp4 | 40s run through every control: open and close each card, keyed cutout, Discard, Apply, Undo, Redraw confirm, Cancel, Redraw, transparent Generate |
