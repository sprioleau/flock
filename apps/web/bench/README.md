# Token scoreboard

A deterministic, offline measure of what the markup chat copilot sends the model. It makes no network calls, no model calls and no Convex calls, so it runs on every commit. A ratchet test keeps the numbers from creeping back up.

## What it measures

Tokens are counted with `gpt-tokenizer` (o200k_base) through one function, `countTokens` in `src/lib/bench/count-tokens.ts`. It stands in for Gemini's tokenizer: ratios between prompts hold and absolute numbers land within about 10%. Read the scoreboard to see whether a change made the prompt smaller. Do not read it as an invoice.

- **Static instructions.** `MARKUP_STATIC_INSTRUCTIONS`, the system prompt.
- **Tool declarations.** The JSON of `{ name, description, parameters }` for the core tools, for each skill's tools and for the worst case with every skill loaded.
- **Repair round.** The input of the extra request a failed tool call costs: the system prompt plus the failed tool's own declaration (worst case is the largest single tool; the scoreboard also shows the old all-tools figure). The worst case is ratcheted.
- **Documents.** The nine finished demo drafts (three brands, three drafts each) plus the SDK demo document, as compact JSON, markup, outline and final HTML, with the mean.
- **Markup breakdown.** For the mean document: tokens in block ids, URLs, reader-visible copy, the `<email ...>` theme line and everything else. Each token goes to the category of the characters it covers, so the parts sum to the total.
- **Brand block.** The capped brand context (the image-style document is excluded; it is sent only when the images skill is used; the block rides the system prompt, not the trailing message) for each demo kit, built by the same formatter the pipeline uses.
- **Conversation.** One scripted session on the Starbucks Hero launch draft: a new draft from a web page (readWebPage then createDraft), then five `edit` turns. Each of the six requests is assembled through `assembleMarkupPrompt` (the same function `pipeline.ts` calls) and its input tokens are counted: system, active tool declarations and messages, including the trailing document context. `stablePrefixShare` is the fraction of a request's input that is a byte-identical prefix of the previous request's serialized input (system, then tools, then messages). It approximates what provider prefix caching could hit.

- **Level 2 markup.** The same static instructions, documents and conversation at markup level 2 (`FLOCK_MARKUP_LEVEL=2`, off by default; see `packages/markup/src/level2`): the level 2 grammar and property sheet, every fixture document in the level 2 view (with its own breakdown, where the `@style` and `@asset` header counts with the theme line and asset handles count as URLs), and the conversation with each edit written against the level 2 view. The fixture translates every level 2 script the way the level 2 edit tool does and throws unless it compiles to the same operations as the level 1 script of that turn.

Skills in the conversation are routed by the regex fallback (`routeMarkupSkills`) because the Clef router is a network call.

- **Tool set changes.** The real-model bench's 26 scripted turns, routed by the regex with only the user messages as history: how many turns declare a different tool set from the turn before (ratcheted as `scriptedToolSetChanges`). Each change empties Gemini's implicit cache.

Every edit script in the fixture is compiled by the real edit compiler, so the fixture cannot drift from the grammar.

## Running it

```bash
pnpm --filter web bench:tokens
```

This writes `bench/results/scoreboard.json` and `bench/results/scoreboard.md`. Commit both when they change. The script runs under vitest because that already resolves the app's path aliases and stubs.

## The ratchet

`bench/budgets.json` holds the current value of each headline metric: static instructions, core tool declarations, worst-case tool declarations, mean markup document, mean brand block and conversation cumulative input tokens, plus the level 2 static instructions, mean markup document and conversation cumulative input. Every budget is a ceiling. The cache metric is the conversation input outside the stable prefix, in tokens. It is counted twice: once with the system text ahead of the tool declarations (the original metric) and once with the tools first, which is the order Gemini's implicit cache was measured to compare (the same request with one declaration appended to the tool list was served nothing from cache). The tools-first count is the one that sees a change in the active tool set wipe the cache. The prefix share is reported but not ratcheted, because it falls whenever the prefix itself shrinks.

The test `src/lib/bench/budgets.test.ts` runs in the normal `pnpm test` and fails with a message naming the metric when it is worse than its budget. The scoreboard is exact, so there is no slack.

- A metric may only move toward better. When you make the prompt smaller, lock the win in:

  ```bash
  pnpm --filter web bench:tokens --update-budgets
  ```

  This lowers each improved budget. It refuses and exits non-zero if any metric got worse. It still writes the scoreboard files.

- Raising a budget needs an explicit decision:

  ```bash
  pnpm --filter web bench:tokens --update-budgets --allow-regression
  ```

  Say why in the commit message.

## When the fixtures change

Changing a demo draft, a demo kit or the conversation script moves the numbers without any prompt change. Re-run the script and update the budgets in the same commit, with `--allow-regression` if a number went up, and say that the fixture caused it.

## Email quality bench

`pnpm --filter web bench:quality` runs a deterministic, rules-based judge over the **rendered email HTML** (`renderToHTML`), so it does not care how the document is represented for the model. The code is in `src/lib/bench/quality/`; `judgeEmailHtml(html, facts?)` returns `{ defects, score, meetsBar }`. Score is 100 minus 25 per blocker, 10 per major and 3 per minor defect, floored at 0.

| Rule                     | Severity                                              | Catches                                                                                                                                                                                                                                                        |
| ------------------------ | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `placeholder-image`      | blocker (minor for the logo, which `no-logo` charges) | grey placehold.co style sample images, the 280 x 80 logo placeholder                                                                                                                                                                                           |
| `image-poor`             | blocker when text-only, else major                    | fewer real content images than the estimated length calls for (target about 2 per 900px screen, line at 1.5 per screen, at least 3 past 2.5 screens); logos, icons, dividers and placeholders do not count                                                     |
| `no-logo`                | major                                                 | no real logo image in the first two bands (a placeholder or a text brand name does not count)                                                                                                                                                                  |
| `duplicate-images`       | major                                                 | the same stored picture used more than once (exact only; near-duplicates need the visual judge)                                                                                                                                                                |
| `too-short`              | major                                                 | fewer than 4 sections or fewer than 76 visible words                                                                                                                                                                                                           |
| `empty-section`          | major                                                 | a band holding only dividers and spacers                                                                                                                                                                                                                       |
| `text-on-image-no-scrim` | major                                                 | text over a background image with no semi-transparent overlay                                                                                                                                                                                                  |
| `count-mismatch`         | major                                                 | "Six picks" (word or digit) over a different number of items                                                                                                                                                                                                   |
| `image-missing-alt`      | minor                                                 | `<img>` with no alt attribute                                                                                                                                                                                                                                  |
| `bad-link`               | major                                                 | empty or `#` href                                                                                                                                                                                                                                              |
| `no-cta`                 | major                                                 | no filled or bordered button                                                                                                                                                                                                                                   |
| `low-contrast`           | major                                                 | WCAG under 4.5:1 body or 3:1 large text, where both colors are inline                                                                                                                                                                                          |
| `small-font`             | minor                                                 | most body text under 13px                                                                                                                                                                                                                                      |
| `no-unsubscribe`         | major                                                 | no unsubscribe link                                                                                                                                                                                                                                            |
| `no-preheader`           | minor                                                 | no hidden preheader text                                                                                                                                                                                                                                       |
| `html-too-large`         | major                                                 | over 102 KB, which Gmail clips                                                                                                                                                                                                                                 |
| `divider-sandwich`       | major                                                 | a shape divider (wave, slant, curve, zigzag: `/d/v1/<shape>-...png`) with a plain `<hr>` directly above or below                                                                                                                                               |
| `uneven-grid`            | minor                                                 | image grid whose column gap differs from its row gap, or whose columns differ in height by more than 10% (inline styles only)                                                                                                                                  |
| `flat-color`             | minor (major before round 3)                          | every section on one background color (a photo band does not count as color; a color change between adjacent sections is a valid transition, no shaped divider is required)                                                                                    |
| `serif-body`             | minor                                                 | more than half of the body words in a generic fallback serif stack (Georgia or Times with no named brand face first; headings do not count)                                                                                                                    |
| `no-image-shape`         | minor                                                 | an email over 2.5 screens with 3 or more content images where none has a border-radius (image or its cell), circle, arch or mask                                                                                                                               |
| `stacked-dividers`       | major                                                 | two plain `<hr>` rules with nothing but spacing between them (a rule, ornament, rule stack or a shape divider between them is fine)                                                                                                                            |
| `low-variety`            | major                                                 | fewer than 4 distinct section shapes, or the same shape twice in a row                                                                                                                                                                                         |
| `mask-overuse`           | minor                                                 | one non-rectangular image mask (leaf, arch, circle, pill, tab, drop, read from the four corner radii) in more than two places; a whole grid row in one shape is one place                                                                                      |
| `sparse-text-rows`       | major                                                 | two or more picture-and-text rows whose text covers under 60% of the picture's height (a thumbnail column under a third of the row is exempt), or three or more stacked full-width heading-and-line items under half a line each (they read better as columns) |
| `alignment-zigzag`       | minor                                                 | three adjacent bands on three different sides (left, center, right); a picture beside text anchors to the picture's side, header and footer excluded                                                                                                           |
| `tight-section-gap`      | minor                                                 | under 32px of section padding, block padding and spacers between two body sections on the same background (the column that reaches the edge sets it)                                                                                                           |
| `weak-heading-contrast`  | minor                                                 | the largest heading under 2.5 times the most common body size                                                                                                                                                                                                  |
| `plain-hero`             | minor                                                 | the hero band (first band with an h1) sits on the email's most common background: no color band or background photo marks the opening                                                                                                                          |
| `small-hero-image`       | minor                                                 | a plain hero whose picture is an inset in a column beside the headline (not on one-color emails, which flat-color and plain-hero already charge)                                                                                                               |
| `shaped-band`            | minor                                                 | a pair of shaped dividers frames a white band inside a colored email, or more than one band is framed by a shaped pair (one edge alone is not a pair)                                                                                                          |
| `uneven-rhythm`          | minor                                                 | a plain `<hr>` with copy above and a heading below whose space below is at least twice the space above and 24px more                                                                                                                                           |

Logo-sized pictures (under 200px) count as content when they are tiles of a grid: two or more side-by-side columns each holding a picture at least 80px wide. Before calibration round 2 a three-column product grid at 160px read as three logos.

Not implemented: collapsed multi-column sections. Whether columns were intended cannot be read from rendered HTML, so any rule would guess.

The set-level variety report (hero and section shape frequencies, share of emails whose hero is the most common one) is printed with `--dir` and written to `quality.md`; it is not a rule. A section shape is columns, image, button, heading and surface (base, color, photo or scrim), e.g. `2col.img.btn.head.base`. The variety report also counts image mask places by shape and prints a **mask dominance** warning when one shape holds more than half of every masked place in the set across at least 3 emails (the same cut again and again across a batch). Perceptual needs stay with the visual judge: near-duplicate photos, overlay text on a logo or on faces, text cropped inside a picture (a banner whose lettering runs off the crop cannot be seen in HTML), whether a shape suits its picture.

### Pixel sidecar

Flock stores pictures behind opaque storage URLs, so the HTML cannot tell a photo from a flat blob of color. An optional sidecar can: `{ "images": { "<img src exactly as in the HTML>": { "isFlatColor": true } } }`. A flat image does not count as a photo (image-poor, duplicate-images, mask and row rules skip it). Produce it with any pixel tool; a reasonable test is fewer than 4 colors covering 90% of the pixels or a per-channel standard deviation under 12. Pass it with `QUALITY_IMAGE_FACTS=<file>` to `--dir` or agreement runs, or as the second argument to `judgeEmailHtml`.

### Agreement with the owner's labels

`QUALITY_AGREEMENT=<labels.json>[,<labels.json>...] pnpm --filter web bench:quality` judges every labelled pair (drafts are `html/<slug>-<letter>.html` beside each labels file) and prints agreement per batch and combined, split into matched pairs (section counts at most one apart) and unmatched ones, which count at half weight. A winner pair agrees when the winner scores strictly higher, a "same" pair when the scores are within 6, a both-bad pair when neither email meets the bar. The pairs compare different briefs, so winner choices are weak evidence; the owner's notes drive the rules. The code is `agreement.ts`.

Calibration round 2 (owner labels on 13 batch 01 pairs and 33 batch 02 pairs): agreement went from 24 of 46 (21 of 37 matched) to 35 of 46 (31 of 37 matched). Batch 01 stayed at 13 of 13.

Calibration round 3 (45 batch 04 pairs with the content held fixed and three designs per brand, so the winner choices are strong evidence here): round 3 agreement went from 22 of 45 (winners 10 of 29, same 11 of 15, both bad 1 of 1) to 40 of 45 (24 of 29, 15 of 15, 1 of 1). Rounds 1 and 2 went from 35 of 46 to 36 of 46; combined 57 of 91 to 76 of 91. The design the owner preferred (hero on a color band with wave edges, a rounded inset picture, thumbnail rows) won 21 of the 23 decided pairs it was in. Changes: `sparse-text-rows` spares thumbnail rows; `flat-color` became minor and `plain-hero` and `small-hero-image` were added, so the credit for a colored opening is bounded at the 6 points of the "same" band; `shaped-band` and `uneven-rhythm` come from the owner's notes. The five pairs still missed: two plain-versus-split hero pairs in one-color emails (tied), the split design beating both others in one brand and the plain design beating the banded one in one brand.

### Mask clips

With `--dir`, the run also counts shaped or cropped images that cut text baked into the picture, a face or a logo. Rendered HTML cannot say what is in a picture, so the check reads each email's safe zones from a sidecar beside it: `<name>.regions.json` next to `<name>.html`, shaped `{ "images": { "<img src as in the HTML>": { "width", "height", "regions": { "text", "faces", "logo", "subject" } } } }` with boxes as fractions of the image (the stored analyses from `lib/image-regions`). The crop is read back from the `<img>` style the renderer writes: `aspect-ratio` with `object-fit: cover`, `object-position` and `border-radius`. It prints one line for the batch ("N of M masked or cropped images cut text, a face or a logo") and one per clip. Emails or images with no sidecar entry are not checked, and it is not a scored rule. The geometry is the SDK's own (`render/safe-zone`), so the check and the crop guard agree. Code: `src/lib/bench/quality/mask-clips.ts`.

Reference ranges. Rules are set against what real brands send, from the Email Love audit of 55 emails (2026-12-15): sans body in 89%, image-led emails at about 2 images per screen (median 7 over 3.55 screens, minimum 3 above 2.5 screens), a shaped or rounded image in 36% (20 of 55 are not square-only), and of 154 section transitions 34% plain rule, 26% background color change, 3% shaped divider. `--dir` prints a "Reference ranges" block with the same measures for the scored folder next to those values. It is a report, not a rule.

Screens are estimated from the HTML in `screens.ts`: declared image heights (or width over aspect ratio, 1.5 when unknown), text from character count, font size and column width (1.5 line height, 0.5 em glyph width, 40px padding), 24px per section, 48px per button, 240px per background photo, side-by-side columns counted once, divided by 900. There is no rendered ground truth in the repo, so treat it as accurate to about 25 percent; it only feeds ratio rules.

Thresholds live in `QUALITY_THRESHOLDS` in `rules.ts`. `minWords` was calibrated on the first 33 real generated emails against a human review.

### The bar

`meetsBar` is a hard gate, separate from the score: false with any blocker or a score under `QUALITY_BAR.minScore` (80, in `judge.ts`). It is calibrated on the owner's hand labels of 13 baseline pairs (calibration round 1): every email in a both-bad pair must fail it and every winner must outscore its loser. The highest both-bad email scores 71, so 80 clears them with margin and equals "at most two majors". The image target is the one threshold tuned to the labels: his preferred emails had three images, the ones he rejected had fewer. It now scales with estimated length (1.5 images per screen, rounded, never fewer than 3 past 2.5 screens), which keeps all 13 labels. The ratchet records `meetsBar` per fixture but does not require it yet.

### The ratchet

`bench/quality-budgets.json` holds a minimum score and a maximum blocker count per bench fixture. The test `src/lib/bench/quality/budgets.test.ts` runs in `pnpm test` and fails when a fixture drops below its budget.

- Lock in an improvement: `pnpm --filter web bench:quality --update-budgets` (refuses and exits non-zero if anything got worse).
- Accept a drop deliberately: `pnpm --filter web bench:quality --update-budgets --allow-regression`, and say why in the commit.
- Score any folder of `.html` files, not ratcheted: `pnpm --filter web bench:quality --dir <folder>` prints a markdown table.

The run writes `bench/results/quality.json` and `quality.md`. The script itself is `src/lib/bench/quality/run-quality.script.ts`, run through `vitest.quality.config.ts` so it can use the `@/` aliases.

## Markup level 2 against the real model

`pnpm --filter web bench:markup-model` is the one bench that calls a real model. The token scoreboard proves level 2 is smaller; this one checks that the model can still edit with it. It runs the same scripted editing conversations against the Gemini model the chat pipeline uses (`DEFAULT_GEMINI_MODEL_ID`, or `GEMINI_MODEL_ID`), once at level 1 and once at level 2, and writes `bench/results/markup-model.json` (every turn, with the scripts as written, tool calls, errors and token counts) and `markup-model.md` (the summary). It is not part of `pnpm test` and nothing ratchets it.

- **Conversations.** The token bench's fixture session (the new draft from a page as history, then its five edit turns on the Starbucks Hero launch draft) plus eight turns on Patagonia Season sale, eight on Allbirds Field journal and five on the SDK demo document: 26 turns per level. The turns live in `src/lib/bench/markup-model-turns.ts`.
- **Requests.** Each request goes through `assembleMarkupPrompt` with the tools `pipeline.ts` builds (registry tools with no execute, the level's `edit` and `getBlock` tools, `loadSkill`), the same step cap, active-tool gating and repair hook (`createToolCallRepairer`). Skills are routed by the regex fallback; Clef is skipped.
- **The browser half.** Every `edit` script is compiled by the real compiler against the current document and applied all or nothing; content tools go through `dispatchContentAction`. A failure goes back to the model as a tool error and the turn auto-continues (at most four times) unless the last step was successful edits that already carried the reply, as in `use-flock-chat.ts`. Host-side tools (readWebPage, listAssets, widgets) are not run; the turns avoid them.
- **History.** The model's own messages are kept, thought signatures included. At level 2 an edit call is stored the way the level 2 edit tool leaves it (the level 1 script plus `asWritten`), so later requests replay what the model wrote.
- **Judging.** A turn passes when its check finds the expected change in the stored document afterwards (read back as level 1 markup, so the same check serves both levels). `markup-model-turns.test.ts` keeps the checks honest: each must fail on the document the turn starts from and pass after a correct edit.
- **Measured per level.** Edit success, repair rounds (repair-hook re-asks plus compile or apply errors sent back), requests, input, output and reasoning tokens per turn from the API usage, thought-signature API errors, missing-signature warnings (split into the model's own calls and the scripted fixture calls, which never had signatures), templateIds named and how many are unknown to the section catalog.

The key comes from `GOOGLE_GENERATIVE_AI_API_KEY` in the environment, else from `apps/web/.env.local` or the file named by `BENCH_ENV_FILE`; only that key and `GEMINI_MODEL_ID` are read and neither is printed. It stays inside the free tier: calls are spaced by `BENCH_MIN_INTERVAL_MS` (6000), a 429 backs off and retries, a daily quota error stops the run and `BENCH_MAX_CALLS` (150) caps every call, repairs and retries included. Turns a limit cuts off are reported as not run and left out of the rates. `BENCH_TURN_LIMIT=<n>` and `BENCH_LEVELS=1|2` make a smaller run. `BENCH_CONVERSATIONS=allbirds,patagonia` runs only the conversations whose name contains one of those words. `BENCH_CAPTURE_FILE=<path>` appends every request body the provider received, with its usageMetadata (promptTokenCount and cachedContentTokenCount), as one JSON line per call, for breaking a turn's input down by part; the key travels in a header, so the file holds no secret.

- **Caching and calls.** Model calls per edit turn (repairs and continuations included), the cached share of input tokens from `usageMetadata.cachedContentTokenCount`, cached and uncached tokens per call, the share of calls with any cache hit and the main-loop steps whose declared tool set changed from the step before (Gemini's implicit cache compares tools first, so each change serves nothing). The pure code is `src/lib/bench/markup-model-metrics.ts`.

**Ratchet.** `bench/markup-model-budgets.json` holds a level 1 floor for the cached share and edit success and a ceiling for calls per edit. A full run (no `BENCH_CONVERSATIONS`, no `BENCH_TURN_LIMIT`, every turn run) fails when a measure is worse than its budget by more than the noise margin in `MARKUP_MODEL_NOISE_MARGINS` (5 points of cached share, a quarter call per edit, two turns of success); a partial run is reported and not checked. `BENCH_UPDATE_BUDGETS=1` locks improvements in and never loosens. The seed values are the last full level 1 run (2026-12-15: 41.4% cached, 1.96 calls per edit, 22 of 26 in the lower of two runs).

Treat one run as a sample, not a verdict to the decimal: 26 turns per level gives a rate within roughly 15 points.

## Visual judge

`pnpm --filter web bench:visual` is a pairwise judge over **rendered email images**: it asks a vision model (Gemini over REST, `gemma-4-31b-it` by default) which of two emails is better and why. It covers what the rules judge cannot see: image use, image shape, layout variety, hierarchy, brand presence (logo), color and text over faces or logos. The code is in `src/lib/bench/visual/`. It is a calibration and comparison tool, not a ratchet: it calls a model, so it never runs in `pnpm test`.

```bash
pnpm --filter web bench:visual left.jpg right.jpg          # prints the JSON verdict
pnpm --filter web bench:visual --calibrate <labels folder> # agreement with hand labels
pnpm --filter web bench:visual --batch <batch folder>      # AB, BC and AC per brand
pnpm --filter web bench:visual --compare <batch> <batch>   # same drafts, two batches
```

Options: `--prompt <version>` (default `DEFAULT_PROMPT_VERSION` in `prompt.ts`), `--model <name>`, `--refs <folder>`, `--env-file <file>`, `--delay <ms>`, `--cache-only` (report from cached answers only and call nothing; use it to read a long run while it is still going).

The verdict is JSON: `winner` (`left`, `right`, `same` or `both-bad`), `lean` (the side ahead even when both are bad), `confidence` (0 to 1), a `better` side and a short note per criterion, and a summary. Left and right are screen positions.

- **References.** Each request also carries four crops of good brand email from the Email Love audit (`REFERENCE_CROPS` in `prompt.ts`): they set the bar for "both-bad". The crops folder is git-ignored, so the repo stores only the file names; pass the folder with `--refs` or `VISUAL_REFS` (the default is the owner's local audit folder).
- **Images.** Emails are scaled to 700px wide and, past 1400px tall, cut into equal tiles with a 60px overlap, labeled "part 1 of 2" and so on (`tiling.ts`). References go at 360px wide. About 2,300 input tokens per call on Gemma and 7,000 on Gemini flash.
- **Key.** `GOOGLE_GENERATIVE_AI_API_KEY` from the environment, else from `--env-file` (default `apps/web/.env.local`). It is never printed.
- **Determinism and cost.** Temperature 0 and a fixed prompt. Every answer is cached in `bench/.visual-cache/` (git-ignored) by prompt version, prompt text, model, tile settings and image hashes, so a rerun is free. Calls are sequential with a 4 second gap and back off on 429 and 5xx, for the free tier.
- **Prompt versions.** Every version used for a reported number stays in `PROMPT_VERSIONS`. Change the prompt by adding a version, never by editing one in place.

`--calibrate <folder>` reads `<folder>/labels.json` (rows of `pair`, `slug`, `left`, `right` draft letters and the owner's `choice`) and `<folder>/jpg/<slug>-<letter>.jpg`, judges each pair in the labeled order and swapped, and writes `visual-calibration-<version>-<model>.json` and `.md` into that folder. `--calibrate` may repeat; each folder is reported and so is the union. It reports exact agreement on the 4-way choice, direction agreement (the judge's winner, or its lean when it says both-bad, matches the owner's side; both-bad matches both-bad), the both-bad versus has-a-winner split, how many topics of the owner's notes (logo, images, divider, grid, color, type, spacing, shape, overlay; keyword matched in `NOTE_TOPICS`) the judge's notes also raise, how often both orders give the same winner and how often each screen position wins. When the two drafts of a labeled pair came from different briefs, the winner is weak evidence: read the split and the note topics first.

`--batch <folder>` judges AB, BC and AC for every `<slug>-<letter>.jpg` in `<folder>/jpg`, in both orders, and writes `visual.json` and `visual.md` there. A pair whose two orders disagree is `split` and counts for nobody; a brand's best draft is the one with the most wins, or none when every pair is both-bad.

`--compare <first> <second>` is the like-for-like check between two generator versions: it judges every `<slug>-<letter>.jpg` present in both folders' `jpg/` once, with the side of each batch chosen by a hash of the draft name (mixed across drafts, stable across reruns), and writes `visual-vs-<first folder name>.json` and `.md` into the second folder.

Model. The Gemini flash models allow 20 free requests per model per day, less than one calibration run in both orders, so the default is Gemma 4 31B on the same key and endpoint: vision capable, with a large free quota, at about a minute a call. The 26B A4B variant is faster but fell into repetition loops on most calls. A greedy answer that loops until the token limit is resampled at rising temperatures (the temperature is cached with the answer); a pair that never parses is skipped and named in the report. Pass `--model gemini-3.5-flash` on a paid key; a per-day 429 stops the run at once with the answers so far cached, and calibration reports the pairs it finished as partial.
