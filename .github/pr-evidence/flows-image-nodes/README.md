# Evidence: Compose logo input, run history and in-place node dropdowns

Checked on commit d755d39 against the dev Convex deployment, with the mock image model. Browser: headless Chromium at 1280 × 800 (shots at 2× scale).

## Before (main at a0f359d)

| File | Caption |
| --- | --- |
| `before-01-dropdown-misplaced-on-canvas.png` | Before: at 50% zoom the Compose Logo dropdown opens far below and to the right of its field. |

## After

| File | Caption |
| --- | --- |
| `after-01-dropdown-under-field-on-canvas.png` | The Logo dropdown on a Compose node at 55% zoom opens right under its field. |
| `after-02-dropdown-under-field-in-panel.png` | The Text dropdown in the side panel opens right under its field too. |
| `after-04-compose-wired-photo-logo-brand-headline.png` | Compose now has four inputs: Image, Logo, Brand and Headline. A photo, a logo image, the Patagonia demo brand and a headline are wired in. |
| `after-05-compose-result-default-logo.png` | First run with the default size and insets: the wired logo sits top left. |
| `after-06-compose-sliders-moved.png` | Logo size moved to 44%, Inset X to 23% and Inset Y to 16%. Each value shows while dragging and saves on release. |
| `after-07-compose-result-bigger-logo-moved.png` | Rerun: the logo is bigger and moved in from the corner. |
| `after-08-corner-none-hides-sliders.png` | Logo corner set to No logo: the three logo sliders are hidden. |
| `after-09-compose-brand-logo-fallback.png` | The logo image node is removed and Brand stays wired: the rerun uses the brand kit's logo (Patagonia). |
| `after-10-generate-card-history-row.png` | Generate image after five runs: the newest image fills the card, the three before it sit in a row underneath and "All 4" sits below them. |
| `after-11-panel-history-grid.png` | "All 4" selects the node and opens the side panel scrolled to History: four earlier images with how long ago each ran. |
| `after-12-history-thumbnail-lightbox.png` | Clicking a History thumbnail opens it full size in the lightbox. |
| `after-13-history-after-reload.png` | After a page reload the three earlier images are still under the card. |
| `demo-compose-logo-and-run-history.mp4` | Demo (2 min 54 s): Compose wiring, sliders, No logo, brand fallback, then five Generate image runs, the History row, the panel, the lightbox and a reload. |

## Results

| Check | Result | Detail |
| --- | --- | --- |
| a. Node dropdown opens under its field on a zoomed canvas | Pass | At 55% zoom the menu starts 4 px below the field. On main at 50% it opened 260 px below it |
| a. Panel dropdown opens under its field | Pass | Menu starts 4 px below the field and lines up with its left edge |
| b. Compose inputs Image, Logo, Brand and Headline | Pass | All four ports are present |
| b. Wired logo appears on the result | Pass | Shown in after-05 |
| b. Size and inset sliders show values while dragging and change the rerun | Pass | The rerun made a new image with a bigger, moved logo |
| b. Unwired Logo with Brand kept uses the brand logo | Pass | The Patagonia logo is used |
| b. Logo corner None hides the sliders | Pass | 3 sliders before, 0 after |
| c. Newest image fills the card with 3 earlier images in a row | Pass | 3 thumbnails and "All 4" |
| c. "All N" opens the panel at History with relative times | Pass | 4 images, 15 s to 34 s ago, History in view |
| c. A thumbnail opens the lightbox | Pass | |
| c. History persists after a reload | Pass | 3 thumbnails after the reload |
| d. No console errors | Pass | None during the whole run |
