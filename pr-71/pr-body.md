<!-- claude-projects-attribution: {"github_login":"sprioleau"} -->
_Requested by **San'Quan** · [project thread](https://claude.ai/code/project/chan_01NyTAhEcgD8RirGnDnpQVY1?thread=cmsg_01NyTAhEcgD8RirGnDnpQVY13kHSPxMTSEs325SiaYiBA2)_

## What this does

Someone brings in about six campaigns they already sent. The Flock agent imports them onto one canvas, learns what they have in common and writes it into the brand's **email-design.md** and **image-style.md**. Every later draft, review, generated image and the in-app agent already read those docs, so new emails come out in that brand's style.

| Step | Tool | New? |
|---|---|---|
| 1. Import each past campaign onto one canvas | `import_email` with the first import's `emailId` | Existing (description now points at the loop) |
| 2. Measure what recurs and look at each one | `analyze_campaigns` | **New** |
| 3. Read and rewrite the style docs | `get_brand_style_docs` / `save_brand_style_docs` | **New** |
| 4. Draft new content in that style | `create_email_drafts` | Existing (now told to follow the docs) |

## Changes

- **`campaign-digest.ts`** (pure). Reads imported Flock documents as *modules* rather than sections, because email tables import as many thin sections (headline, paragraph and button each in their own). Names each module in Flock's vocabulary (header, hero-overlay, hero-image, image-grid, product-cards, split, band, text-cta, footer...). Tells three build formats apart: **designed** (live text and photos), **image-sliced** (the design is baked into full-width pictures) and **letter** (a plain note from a person). Marks a fact as recurring only when at least half the set shows it, and never from one email. Ignores invisible preheader padding.
- **`analyze_campaigns`** returns the digest, a mobile screenshot of each campaign and a short guide to turning both into style docs.
- **`updateBrandKitStyleDocs`** Convex mutation: by kit id, owner-only, either doc optional, saved as the person's own so a re-scrape keeps it, validated all-or-nothing.
- **Importer** now keeps a button's corner radius from the link or its cell, so pill CTAs stay pills (it was dropped before, so every imported button read as square).
- **MCP 1.21.0** (minor: three new tools, no input changes), changelog and manifest updated.
- **`flock-email-campaign` skill** documents the loop.

## Why screenshots matter here

Run on real campaigns, the digest showed that most DTC brands build emails as **image slices**. Four of six Graza emails are full-width JPGs with the type, color and layout baked in. The block structure alone says "image ×6", so the tool flags those campaigns and tells the agent the pictures carry the style. That is why `analyze_campaigns` returns a screenshot of every campaign.

## Testing

| Suite | Result |
|---|---|
| `campaign-digest.test.ts` (new, real importer on designed, image-sliced and letter fixtures, plus "an image" wording) | 8 passed |
| `brand-style-docs-backend.test.ts` (new, real Convex code via convex-test: owner-only, re-scrape keeps learned docs, all-or-nothing, clears) | 6 passed |
| `tools-style.test.ts` (new: resolution, ownership, screenshots, errors, annotations) | 10 passed |
| `html-email-import.test.ts` (button radius added) | 17 passed |
| MCP route manifest test | 7 passed |
| Related suites (`lib/mcp`, `lib/campaign-style`, importer, `api/mcp`, brand context) | 275 passed |
| Full `apps/web` vitest | 3,879 passed, 2 failed. Both failures (`generation.test.ts` reference image and `extract-page-budget.test.ts` step order) fail the same way on `feat/document-ladder` without this branch. |
| `tsc --noEmit` and `eslint` | clean |

### Digest on real campaigns (Email Love library, Graza, last six sends)

```
How they are built: 4 image-sliced, 2 letter.
- Built as full-width image slices: the design lives in the pictures, so read the screenshots (4 of 6)
- Opens with a hero-image section (4 of 6)
- Image-led (at least 3 photos) (4 of 6)
- Short (under 120 words) (5 of 6)
## Each email

- **2376372.html** (image-sliced): hero-image → image ×5 → text ×2 → footer ×7
  26 words · 6 photos · 0 buttons
- **2402338.html** (image-sliced): hero-image → image ×10 → footer ×9
  26 words · 11 photos · 0 buttons
- **2415361.html** (letter): text
  365 words · 0 photos · 0 buttons
- **2431725.html** (image-sliced): hero-image → image ×6 → text → footer ×8
  26 words · 7 photos · 0 buttons
- **2438947.html** (image-sliced): hero-image → image ×5 → text ×2 → footer ×7
  26 words · 6 photos · 0 buttons
- **2443771.html** (letter): text
  95 words · 0 photos · 0 buttons
```

Parachute (four sends): 2 image-sliced and 2 designed, all open on a text bar then 2 to 9 photos, footer every time.

## Live run (local app + dev Convex)

Run on a Mac against the **dev** Convex deployment (`npx convex dev --once`, never prod) and the local app (`pnpm dev`). I called the local MCP server at http://localhost:3000/api/mcp over HTTP with the session token of an anonymous Flock session (the pasted-token fallback), so every tool ran as a real signed-in person through the real route.

| Step | Tool call | Result |
|---|---|---|
| a | `scrape_brand graza.co` | New Graza kit, 5 source images |
| b | `import_email` × 6 into one email with `brandKitId` | 6 drafts on one canvas (63, 83, 19, 67, 63 and 11 blocks) |
| c | `analyze_campaigns` | Digest below plus 6 mobile screenshots |
| d | `get_brand_style_docs` then `save_brand_style_docs` | Campaign Patterns and From Past Campaigns sections saved as the person's own |
| e | `create_email_drafts` before and after saving | Two drafts for one January fresh harvest restock brief |

**The 6 campaigns on one canvas.** Each import lands as its own draft in the same email. The photos show as alt text because the campaign images' host now refuses every request (403), so this is the structure only.

| Six imports zoomed out | Close up |
|---|---|
| <img src="https://github.com/sprioleau/flock/blob/24fd73efc13d409a18efb63d138717d7e32f03bd/.github/pr-evidence/ladder-style-transfer/canvas-six-imports.png?raw=true" alt="Six imported Graza campaigns side by side on one Flock canvas" width="360"> | <img src="https://github.com/sprioleau/flock/blob/24fd73efc13d409a18efb63d138717d7e32f03bd/.github/pr-evidence/ladder-style-transfer/canvas-imports-53pct.png?raw=true" alt="Three of the imported campaigns at 53 percent zoom" width="360"> |

**What analyze_campaigns sends back.** A mobile screenshot per campaign. Left: an image-sliced promo (pictures missing for the reason above). Right: a plain letter.

| Image-sliced promo | Letter |
|---|---|
| <img src="https://github.com/sprioleau/flock/blob/24fd73efc13d409a18efb63d138717d7e32f03bd/.github/pr-evidence/ladder-style-transfer/analyze-mobile-2376372.jpg?raw=true" alt="Mobile screenshot of an image-sliced Graza promo" width="360"> | <img src="https://github.com/sprioleau/flock/blob/24fd73efc13d409a18efb63d138717d7e32f03bd/.github/pr-evidence/ladder-style-transfer/analyze-mobile-2443771.jpg?raw=true" alt="Mobile screenshot of a Graza letter email" width="360"> |

Digest (full text in [campaign-digest.md](https://github.com/sprioleau/flock/blob/24fd73efc13d409a18efb63d138717d7e32f03bd/.github/pr-evidence/ladder-style-transfer/campaign-digest.md)):

```
How they are built: 4 image-sliced, 2 letter.
- Left-aligned text (6 of 6)
- Short (under 120 words) (5 of 6)
- Built as full-width image slices: the design lives in the pictures, so read the screenshots (4 of 6)
- Opens with a hero-image section (4 of 6)
- Sequence hero-image → image (4 of 6)
- Uses an image section (4 of 6)
```

**The saved docs on the Brand page.** email-design.md gains a Campaign Patterns section (two formats, length, one playful button per photo, title case verbs over all caps). image-style.md gains From Past Campaigns, written from the campaigns' photo descriptions since the photos themselves would not load. Every claim says how many campaigns show it. Full text: [saved-email-design.md](https://github.com/sprioleau/flock/blob/24fd73efc13d409a18efb63d138717d7e32f03bd/.github/pr-evidence/ladder-style-transfer/saved-email-design.md) and [saved-image-style.md](https://github.com/sprioleau/flock/blob/24fd73efc13d409a18efb63d138717d7e32f03bd/.github/pr-evidence/ladder-style-transfer/saved-image-style.md).

| email-design.md | image-style.md |
|---|---|
| <img src="https://github.com/sprioleau/flock/blob/24fd73efc13d409a18efb63d138717d7e32f03bd/.github/pr-evidence/ladder-style-transfer/brand-email-design-campaign-patterns.png?raw=true" alt="Brand page showing the saved Campaign Patterns section of email-design.md" width="360"> | <img src="https://github.com/sprioleau/flock/blob/24fd73efc13d409a18efb63d138717d7e32f03bd/.github/pr-evidence/ladder-style-transfer/brand-image-style-from-campaigns.png?raw=true" alt="Brand page showing the saved From Past Campaigns section of image-style.md" width="360"> |

**Before and after.** The same brief drafted from the scraped docs only, then from the saved docs. Before: an arch hero on a dark band, three text columns and an all caps "SHOP THE TRIO". After: logo then a full-width product hero, one idea per photo with nickname lines ("Sizzle: the cooking one"), short playful copy and a title case "Get the goods" button, as the Graza sends do.

| Before (scraped docs) | After (learned from 6 campaigns) |
|---|---|
| <img src="https://github.com/sprioleau/flock/blob/24fd73efc13d409a18efb63d138717d7e32f03bd/.github/pr-evidence/ladder-style-transfer/draft-before-scraped-docs.jpg?raw=true" alt="Restock draft written from the scraped docs only" width="360"> | <img src="https://github.com/sprioleau/flock/blob/24fd73efc13d409a18efb63d138717d7e32f03bd/.github/pr-evidence/ladder-style-transfer/draft-after-saved-docs.jpg?raw=true" alt="Restock draft written following the saved campaign patterns" width="360"> |

### Demo

https://github.com/user-attachments/assets/502093eb-3f69-4266-b386-81a8136bf18c

<img src="https://github.com/sprioleau/flock/blob/24fd73efc13d409a18efb63d138717d7e32f03bd/.github/pr-evidence/ladder-style-transfer/style-transfer-demo.gif?raw=true" alt="Demo: six imports then the saved docs then the before and after drafts" width="760">

[Full quality MP4 (67 s)](https://github.com/sprioleau/flock/blob/24fd73efc13d409a18efb63d138717d7e32f03bd/.github/pr-evidence/ladder-style-transfer/style-transfer-demo.mp4?raw=true)

### Found and fixed in this run

- The digest wrote "Uses a image section". It now picks a or an, with a test (`24fd73e`).

### Checks after the fix

| Check | Result |
|---|---|
| `vitest run src/lib/campaign-style src/lib/mcp` | 25 files, 226 passed |
| `tsc --noEmit -p convex/tsconfig.json` | clean |
| `pnpm lint` | 0 errors (5 existing warnings) |
| `apps/web` `tsc --noEmit` | 3 errors, all in `src/app/mcp/consent` and `src/app/mcp/sign-in`, which this PR does not touch |

### Notes from the run

- The first `save_brand_style_docs` failed with "Could not find public function for brandKits:updateBrandKitStyleDocs" a few minutes after I pushed it: something else pushed to the shared dev deployment in between. Pushing again fixed it. Prod still needs `npx convex deploy` before merge.
- The campaign images' host returns 403 for every image, so the visual half of the loop (photo subjects and crops from the screenshots) could not be judged on these inputs.

## Not in this PR

- **No UI change,** so there are no before and after screenshots. The canvas already shows imported campaigns side by side when they share an email.
- **Needs `npx convex deploy`** before `save_brand_style_docs` works anywhere (new Convex function, no schema change). `analyze_campaigns` and `get_brand_style_docs` use existing queries.
- **Live end-to-end run:** done locally against the dev Convex deployment. See Live run below.
- An in-app "Learn this brand's style from these drafts" action on the canvas would make this one click for people who do not use an agent.

---
_Generated by [Claude Code](https://claude.ai/code)_


