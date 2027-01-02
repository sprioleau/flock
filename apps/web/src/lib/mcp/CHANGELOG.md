# Flock MCP server changelog

The version is `MCP_SERVER_VERSION` in `config.ts`, sent to every client as `serverInfo.version`.

- **Major:** a tool is removed or renamed, or an existing call would break (a new required input, a removed input).
- **Minor:** a new tool or a new optional input.
- **Patch:** descriptions, messages, fixes and speed.

Every tool surface change also regenerates `src/app/api/mcp/mcp-tool-manifest.json`:

```bash
UPDATE_MCP_MANIFEST=1 pnpm vitest run src/app/api/mcp/route.test.ts
```

## 1.31.2 (2027-01-02)

- The server no longer offers change notifications for its tool and prompt lists, which only change with a deploy. A client that asks for them gets an answer straight away instead of a stream that stays open until the function times out. No change to the inputs.

## 1.31.1 (2026-12-30)

- `import_email` with `imageUrl`: tilted notes, cards and signs come back as pictures with layers, so `layer_picture` can change their words, colors or tilt. Fonts, sizes, colors and spacing are measured from the picture instead of guessed, and a textured backdrop behind words becomes the section's background picture. No change to the inputs.

## 1.31.0 (2026-12-29)

- New tool `layer_picture`: stacks shapes, photos and words at any angle and bakes them into one picture, for the tilted signs, stickers and labels email HTML can't show as live text. Free, because nothing is drawn by a model. The layers are kept, so a later call changes one word or one layer by id and a person can reopen the picture in the studio's layer editor.

## 1.30.0 (2026-12-29)

- `import_email`: new optional input `imageUrl`, a PNG or JPEG of a whole email. It comes back as an editable draft with live text, buttons and dividers, and lists each part that stayed a picture with the reason. Costs 1 credit. If nothing can be read, every band is imported as an image section, ready for `inspect_slices` and `rebuild_slices`.
- Buttons take `fontSize`, `fontWeight`, `letterSpacing`, `backgroundGradient` and `shadow`. Dividers take `roundness` on a curve and can cut into the photo beside them.

## 1.29.0 (2026-12-18)

- New tool `make_graphic`: makes a designed picture from a short headline, the brand's logo, font and colors and a real product image, in one of eight layouts. Free, because nothing is drawn by a model. On an image that is already a graphic it changes only the fields passed and keeps the rest. Common mistakes (a logo that fades into the background, a headline too small for a phone, a product that stops short of the edge) are corrected before the picture is saved. People edit the same graphic in the Content Studio.

## 1.28.2 (2026-12-17)

Brand kits carry web fonts. No change to any tool's inputs.

- `scrape_brand`: when the site's heading or body font loads from Google Fonts or Bunny Fonts, the kit keeps it as a web font (narrowed to that one family) beside the email-safe font, and the summary names it. Typekit and self-hosted fonts are never kept.
- `create_email_drafts`, `create_brand_draft` and `apply_theme`: a draft from a kit with a web font loads it and puts it first in the heading or body stacks, with the email-safe font after it. Apple Mail shows the brand font; Gmail and Outlook show the email-safe one.
- `create_brand_draft`: text runs and buttons a saved component set in the kit's email-safe font move to the web font stack; any other font stays.

## 1.28.1 (2026-12-17)

Fixes, no change to any tool's inputs.

- `import_email`: an empty fixed-width gutter cell between two columns becomes the row's gap, so a menu's links keep their spacing instead of running together.
- `rebuild_slices`: a photo cut across a slice's whole width stays edge to edge; the section drops its side margins and the copy keeps them.
- `scrape_brand`: the logo comes from a logo-labeled header element (even an unlabeled SVG wordmark after a long menu), falls back to that header logo when a declared logo is dead, and is never the social card photo.

## 1.28.0 (2026-12-17)

Composable layout primitives replace layout-shaped props. 1.26.0 and 1.27.0 never shipped to production, so their removed props break no released client.

- Rows can nest inside columns, at most 3 rows deep on any path from a section down. A card holding side-by-side cells is a column with a box style around a row.
- Rows and columns share one box style: `backgroundGradient` (with a solid fallback), `borderStyle` (solid, dashed or dotted), `shadow`, `minHeight` and `badge`. Background, border, radius and padding are unchanged.
- `badge`: a short label attached to any row or column, at a top or bottom corner or the middle of that edge, either flush on the edge or inset as a pill.
- Column `width` (fixed px or `"fit"`) and `gap` (space between its children). Row `gap` (space between cells) and `align` (where a group of narrow cells sits).
- Image `derivedFrom` records the source image, tool and settings an image was made with, so a tool can re-run from the source.
- Removed: row `edgeLabel`, `edgeLabelColor` and `edgeLabelTextColor` (use `badge`), and image `headlineArt` (now `derivedFrom`).
- `set_image_headline`: `side` accepts `center` and a new optional `vertical` (top, middle or bottom) places the type up and down.

## 1.27.0 (2026-12-17)

- New tool `set_image_headline`: sets a headline (with an optional eyebrow and subline) into the picture of an image block, the way brands bake hero headlines into their art. Type is set in the email's brand web font when it can be read (Google Fonts or a TTF, OTF or WOFF file), otherwise a clean sans; it is sized to fit the chosen half and colored dark or light against the art. Alt text becomes the words set in the picture.
- Image blocks gain an optional `headlineArt` property (written only by `set_image_headline`) that keeps the clean art, the words and the layout, so changing the headline re-renders from the art instead of stacking type on type. `apply_image` with another picture drops it.
- `generate_images`: the description says the model draws no lettering and points at `set_image_headline`.

## 1.26.0 (2026-12-17)

- Rows can be cards: new optional row properties `borderRadius`, `borderSize` and `borderColor`, for a card that holds side-by-side content (a plan with its price and a Select button).
- New optional row properties `edgeLabel`, `edgeLabelColor` and `edgeLabelTextColor`: a short tab set flush on a card's top-left edge ("Most popular", "Best value").
- `import_email`: a bordered or filled card whose content sits side by side becomes a row card; side-by-side cells keep their vertical alignment.
- `save_brand_component`: a section holding only a spacer no longer pulls the component's side inset in.

## 1.25.1 (2026-12-17)

- `analyze_campaigns`: the Image Build section is calibrated on real campaign images. Logos, store badges and banner strips are left out; a photo is told by fine grain or a wide spread of colors, so small crisp graphics no longer read as photos. Heroes report large type set into the art and which half it sits on, and the Directions line says so.

## 1.25.0 (2026-12-17)

How a brand builds its images. One new optional input and new output fields; nothing existing breaks.

- `analyze_campaigns` reads each campaign's images (up to 24, through the same address guard as the site scrape) and measures how they are built from their pixels, with no model call: flat color fills, smooth renders or photographs; a cut-out on a solid color, a transparent cut-out or full-bleed; how many subjects; whether the subject is in the background's own color (tonal, as in wardrobe matching the backdrop); and type set in the picture. It sums them up as an `## Image Build` section with a one-line `Directions:` for image-style.md. Type and 3D-vs-photo are heuristics and say so. New output fields `imageBuild` and `imageTraits`; new optional input `includeImageTraits` (default true) turns it off.
- `generate_images` (without reference images) puts the brand's `## Image Build` Directions line at the head of the style it sends the model, so it survives a long image-style.md being cut.

## Unreleased

Component instances (repeated sections stored once with per-copy overrides). No tool inputs change.

- Every draft tool reads a draft with its component instances expanded into ordinary blocks, so `get_email_outline`, `preview_email`, `export_email_html`, `preview_version` and the screenshots show and name every block as it renders. A draft without components reads exactly as before.
- `get_email_outline` ends with one line per component naming the sections that are copies of it.
- `edit_email` on a block inside a copy writes words, images, links, button labels and colors as overrides on that copy only. Any other edit there turns that copy into ordinary blocks and applies the edit in the same undo step.

Batch 04 fixes. No tool inputs or outputs change.

- `create_email_drafts` fills empty photo slots only from library images that belong to the active brand (one of the kit's own images, or taken from the brand's site). Another brand's uploads and generated images never fill a slot, and without a brand no library image does.
- Feature tiles the caller wrote without photos stay text unless every tile gets a photo, so a row never shows photos over a lone text tile.
- hero-arch, circle-list and quote-portrait keep their shape wherever it cuts no face, words or logo, and they take the one masked section per draft before any other section.
- A product shot on a plain backdrop is cropped in to the product (the tightest aspect that keeps it whole) instead of showing a frame of empty backdrop.
- Round 3 (owner labels on batch 04): in a set of two or more drafts the first draft's plain photo lead opens on the arch photo on a brand-color panel when its copy is short and a photo is available; the siblings still open on other leads. A single draft opens on the panel too unless its photo is calm enough to carry type (the overlay), is a strip (the banner crop) or is a product on a plain backdrop. With dividers left on "auto" the panel gets a wave on both edges.
- Every draft of a set carries a color band (two at most, never two in a row). A sibling that lost the panel lead takes a brand color band lower down, and the panel lead no longer stops a quote from taking its band.
- A wave borders one band per draft at most, and no shaped divider borders a white band. On a page that is itself a color, a panel that would paint white takes a brand palette color that stands apart from the page (or a shade of the page) instead.
- Plain rules between sections sit as far under the copy above as over the heading below (36px each with the default spacing, was 32px and 72px), and a shaped divider sits as far from the copy above as from the heading below.

Batch 03 fixes. No tool inputs or outputs change.

- `create_email_drafts` no longer rejects a working logo whose server answers a HEAD request compressed (the compressed length is not the file size), so SVG logos on such hosts render again.
- A header with no usable logo shows the brand name the caller gave the header (not the kit's full site title) at a size that keeps it on one line.
- The photo pool leaves out the kit's logo and its variants, SVGs, icons, badges, social network images and anything smaller than 300 by 150. Each kit and caller photo is read once per call (cached) for its size and visual fingerprint.
- A section of tiles that only some photos fit is re-cut to the photos it has: the tiles with photos form a photo row and the rest follow as text tiles, or a lone photo sits beside the other tiles' copy. A tile with no matching photo takes a neutral brand photo first (photos described only by a camera file name such as `IMG_1019.JPG` now count as neutral). Text tiles become photo tiles when the unused photos cover every tile.
- The same picture stored twice (read_web_page's copy and the brand scan's) is recognised by its visual fingerprint and never shown twice in a draft.
- A photo whose product name only shares a word with a caption (espresso glasses under "Espresso Series 1") is no longer taken for that product.
- Drafts with no photo slot get one whenever any photo is available, including the caller's photos from sibling drafts, and a caller's banner-shaped lead photo is cropped to 16:9 once its size is measured.
- `read_web_page` no longer falls back to a map, diagram, illustration or screenshot as the lead image when the page has a photo.

Safe zones. No tool inputs or descriptions change.

- `create_email_drafts` keeps masks and crops off text baked into a photo, faces and logos when the photo has been analysed: a circle or arch slides its crop to keep them, or falls back to a rounded rectangle when no crop can, and a banner-shaped lead photo is left whole instead of cut to 16:9 when the crop would cut its text. Photos not analysed yet are analysed after the call, once per file, for later drafts.

Composition round 2. No tool inputs change; `list_section_templates` shows each list template's copy length range in its item descriptions.

- `create_email_drafts` picks the layout the copy fills: photo rows whose copy runs under 140 characters become photo columns, columns with longer copy become rows, and a stacked list of one-line items becomes text columns.
- Masks follow the pictures: the leaf is no longer a default anywhere, a mask stays only where the photo analysis says it suits (an arch over a tall centred bottle), at most one section per email keeps one, and a photo with no analysis shows as a rounded rectangle at the same proportion.
- A plain one-column photo lead with short copy is set as type on its photo when the photo is clear under the text area (no face, no main subject, no words in it), in one draft of a set at most.
- No three neighbouring bands start on three different sides: a picture beside text is mirrored, or a centred band set on the left, to remove the zigzag.
- More room between and inside sections (half a spacing unit more above and below each) and level-1 headings at 36px, over 2.5 times the body text.

## 1.24.0 (2026-12-17)

Images that know what they are, and GIFs. Two new tools and new optional inputs; nothing existing breaks.

- Every image Flock analyses now also stores its main colors (with how much of the picture each covers), whether it is animated and a short phrase saying what it shows. Images analysed before are analysed again the next time they are used.
- `list_images` shows those, searches what an image shows (every word must match), filters animated or still images and, given a `color`, ranks images by how well they go with a band or background of that color.
- `animate_images` makes a looping GIF from the person's own photos (a crossfading slideshow of 2 to 4, or a slow push-in on one), under 2.5 MB, and saves it to the content studio.
- `analyze_campaigns` counts GIFs in the references and its guide asks for what moves in them in image-style.md.
- `match_image_background` (new) recolors the plain background of lettering, a drawing or a cut-out to a band's exact color, so generated lettering sits in the band with no box. `create_brand_draft` asks for it after generating lettering, with a spelling check; `rebuild_slices` asks for type sizes read off the preview.

## 1.23.0 (2026-12-17)

Rebuild image-sliced emails as live sections. Two new tools; no existing input changes.

- `inspect_slices` shows each image slice of an imported email at 600px with a measuring grid and the band color sampled from its edges. Read-only.
- `rebuild_slices` replaces the slices of one module with one live section: the band color, photos cut out of the slices with their rounding and frame, lettering kept as cut-out art, the copy as live text in matching type and a real button. One undoable step. The cut-outs are stored in the person's image library. A photo pair shares one proportion (`aspect`, defaulting to the nearest to the first cut) so photos dropped in later line up.
- `analyze_campaigns` guide: rebuild image-sliced modules before saving them as brand components.
- `list_brand_components` gives each image slot's current picture; `create_brand_draft` says to make new lettering for a lettering slot with `generate_images`, using that picture as the reference.
- `import_email` keeps a builder's icon row (Klaviyo's kl-table) as one row instead of a section per icon.

## 1.22.0 (2026-12-17)

Build new emails from a brand's own modules. Three new tools; no existing input changes.

- `analyze_campaigns` now lists the modules the campaigns repeat (the same layout in two or more emails), with the draft and section ids of each copy, and its guide asks the agent to save them.
- `save_brand_component` lifts one module (1 to 6 consecutive sections; thin imported sections on one background are merged) out of an imported email and keeps it on the brand kit, with a name and when to use it. It returns the module's slots: every text, button, link and photo a new email fills.
- `list_brand_components` shows a brand's components with their slots, the reference's own content and its length.
- `create_brand_draft` builds one draft from filled components (and catalog sections where the brand has none) on an existing email, such as the canvas holding the references, or a new one. Every slot must be filled, kept or removed, so a reference's old copy never ships by accident; nothing is created if any section is wrong.

## 1.21.0 (2026-12-15)

Learn a brand's style from its past campaigns. Three new tools; no existing input changes.

- `analyze_campaigns` reads 2 to 12 imported campaigns (an `emailId` holding them, or `documentIds`) and returns a measured digest of what recurs across them: how they open, section kinds and order in Flock's own vocabulary, photo shapes and proportions, button shape and fill, headline case, fonts and length. It adds a mobile screenshot of each for what only the eye can judge, and a short guide to turning the digest into style docs. Read-only.
- `get_brand_style_docs` reads a brand kit's email-design.md and image-style.md, with who wrote each.
- `save_brand_style_docs` replaces either or both. They are saved as the person's own, so a later re-scrape keeps them, and they reach every later draft, review, generated image and the in-app agent.
- `import_email` and `create_email_drafts` descriptions point at the loop: import past campaigns into one email, analyze them, save the docs, then draft.

## 1.20.1 (2026-12-15)

Batch 02 fixes. No tool inputs change; `read_web_page` gains an optional `logos` output.

- `create_email_drafts` matches photos to their captions: a slot titled with a product takes the photo whose alt text, library name or file name names it, and never a photo of a different product (the photo is left out instead). No photo appears twice in a draft, so the hero is never repeated lower down. Shaped section dividers are no longer mistaken for the caller's photos, and a product tile left without a matching photo sits its copy level with its neighbours' names.

Composition fixes for `create_email_drafts`. No tool or input changes.

- A closing call to action keeps the caller's own label and link (a "Shop Men" closing button after a "Shop Women" lead is no longer rewritten). Only a vague label such as "Learn more" still takes the specific label written for the same link.
- Two plain rules never stack: a section that ends on a rule above a footer that opens on one gives up its own.
- A banner-shaped lead photo (height under 0.4 of its width) is cropped to 16:9 instead of showing as a thin strip.
- When the brand has photos no draft is text alone: a short draft's type-only lead becomes a photo lead (inset, split or headline then product) without adding sections.

Logo fixes in `create_email_drafts`. No tool inputs or descriptions change.

- A kit logo that is an empty, non-image or stub-sized file (such as a 0-byte favicon) is skipped: the next logo variant is used, then the brand name as text.
- A cream logo made for a dark band is swapped for the kit's dark variant on a light header, and a logo-only header takes a band color the logo reads on. With no variant that reads, the brand name shows as text in a readable color.

`read_web_page` no longer returns a logo as the lead image or as a suggested hero `imageSrc`.

- A logo (matched by filename, alt, SVG, header or nav placement, wide strips, the page's own schema.org logo or an og:image logo card) is now returned in a separate optional `logos` list, never in `images`.
- When the reader's lead image was a logo, the largest content photo becomes the lead.

## 1.20.0 (2026-12-15)

Four more section templates from the Email Love audit. Additive: new `templateId` values only.

- New templates: `image-mosaic-flip` (the mosaic with its large photo on the right), `numbered-grid` (2 to 4 staggered photos with numbers and a legend), `stats-grid` (2 to 4 numbers as a two-by-two grid) and `deadline-cards` (2 to 4 cut-off dates).
- A second mosaic in an email becomes `image-mosaic-flip`, and a second stats band becomes `stats-grid`.

## 1.19.0 (2026-12-15)

Five more section templates from the Email Love audit of 55 real emails. Additive: new `templateId` values only.

- New templates: `hero-inset` (headline first, then a photo matted on a tinted band), `hero-type` (a type-only lead for emails with no strong photo), `circle-list` (2 to 5 items with round photos), `steps` (2 to 4 numbered steps) and `link-index` (3 to 6 ruled rows with arrows).
- Sibling drafts can lead with `hero-inset`, and feature lists can re-cut as `circle-list`.
- Shorter `scaffoldSection`, `createDraft` and `proposeSectionVariations` descriptions, so the five new ids fit inside the existing token budgets.

## 1.18.0 (2026-12-15)

Six picture-led section templates, and drafts that differ and carry color. Additive: new `templateId` values only.

- New templates: `hero-arch` (arch photo on a brand-color panel), `hero-collage` (two-photo offset collage), `hero-corner` (full-bleed photo, type anchored bottom-left), `image-trio` (2 to 4 arch-topped photos with captions), `image-rows` (alternating photo and copy rows) and `quote-portrait` (quote with a round photo on a brand band).
- Sibling drafts walk a wider set of leads and re-cut their bodies to match, and one email no longer repeats a body layout further down.
- A draft on a neutral ground from a brand with a real color gets one colored band, with readable text on it.
- `create_email_drafts` guidance and the campaign prompt name the new templates.

## 1.17.2 (2026-12-15)

`create_email_drafts` fills photo slots from the brand kit. No tool inputs change.

- Hero, product, feature, gallery and mosaic image slots now take the brand kit's scraped source images, then the caller's uploaded and generated library images, as the in-app agent does. Before, they kept the template's grey "600 x 600" sample. An `imageSrc` the caller passes is kept and is never replaced.
- A slot that still has no real image is removed instead of shipped as a placeholder: a text-and-image hero becomes a full-width text hero, a product card keeps its name and price, and a section made only of images is left out.
- A header-centered logo that became the brand name no longer leaves a stale child id on its section.
- Preheader: drafts cannot carry one yet. The document model has no preheader field (the renderer only takes it as a send-time option), so no input was added.

## 1.17.1 (2026-12-15)

`create_email_drafts` fills the brand logo. No tool inputs change.

- Header logo slots now take the brand kit's logo. Before, every header kept the template's grey 280 x 80 placeholder image.
- A brand with no usable logo gets its name as bold text in the header instead of a placeholder image.
- `scrape_brand` now copies the logo and social card into Flock's storage after saving the kit, as the in-app scan does, so an inline SVG logo is usable in drafts.

## 1.17.0 (2026-12-11)

Three new section templates for commerce emails. Every 1.16 call still works.

- `product-grid`: 2 to 6 products two or three to a row, each a square photo, its name, its price and a buy link. Optional `heading`, `columns` (2 or 3) and `buttonLabel`.
- `comparison`: exactly two options side by side over 2 to 6 rows of checks, crosses or short values, with an optional badge, button and text link.
- `offer`: an offer line at display size with its discount code set large between two rules, small-print terms and one button.

## 1.16.0 (2026-12-11)

Compose gets full headline and logo placement controls. Every 1.15 call still works.

- Compose data takes optional `textAnchor` and `logoCorner` from 9 points: top-left, top-center, top-right, middle-left, center, middle-right, bottom-left, bottom-center and bottom-right. `logoCorner` also takes `none`. `textPosition` still works and maps to top-center, center or bottom-center.
- Compose data takes optional `textAlign` (left, center or right), `textSize` (2 to 20, percent of width), `textWidth` (20 to 100, percent of width, so the headline wraps), `lineHeight` (0.8 to 2), `textOffsetX` and `textOffsetY` (0 to 45), `textFont` (sans, serif or display) and `textWeight` (regular or bold).
- Compose data takes optional `overlay` (gradient, tint or none), `overlayColor` (auto, black, white or brand) and `overlayStrength` (0 to 100) to keep the headline readable.

## 1.15.0 (2026-12-10)

Compose takes a logo image and places it precisely. Every 1.14 call still works.

- Compose has a new `logo` image input. An image wired there is the logo; without one the wired Brand's logo is used as before.
- Compose data takes optional `logoSize` (5 to 60, percent of the image's width) and `logoOffsetX` and `logoOffsetY` (0 to 45, percent of the shorter side, in from the chosen corner).
- Compose's text input is labelled Headline.

## 1.14.0 (2026-12-10)

Findings whose blocks changed after the persona checked are kept as `outdated` instead of disappearing. Every 1.13 call still works.

- `list_findings`: `status` accepts `outdated`, and finding `status` may now be `outdated` in the output (with `isStale` true). An outdated finding is closed and has no edits; the persona may raise the same issue again on a later review.
- `resolve_finding`: an outdated finding counts as already closed and is left as it is.

## 1.13.0 (2026-12-10)

Image blocks get more shapes, quarter turns and per-corner control. New optional inputs only; existing shapes render exactly as before.

- `edit_email`, `get_edit_schema`: image `shape` adds `leaf`, `leaf-mirrored`, `tab`, `drop` and `soft`.
- New optional image properties `shapeRotation` (0, 90, 180 or 270, clockwise; turns the mask, never the photo) and `shapeCorners` (`topLeft`, `topRight`, `bottomRight`, `bottomLeft`, each 0 to 100).

## 1.12.0 (2026-12-10)

Groups hold their nodes. Every 1.11 call still works.

- `edit_flow`: new `groupNodes` action wraps nodes in a group fitted around them with room for its label, `ungroup` removes a group and leaves its members where they are and `setGroup` changes a group's position, size and members in one change.
- Group data takes optional `memberIds`, the nodes the group holds. A node sits in one group at most and groups never hold groups. A group saved without a list holds the nodes wholly inside its frame.
- `removeNodes` takes deleted nodes off their group's list. Deleting a group still keeps its members.
- `pasteNodes`: a pasted group holds only pasted nodes.
- Node sizes may now reach 20000 on each side, so a group can wrap a large part of a flow.
- `get_flow` lists each group's members.

## 1.11.0 (2026-12-10)

Routers tidy wiring instead of gathering lists. Inputs are unchanged; one old router call no longer works.

- `edit_flow`, `create_flow`, `get_flow`: a Router now has one row per wire. Input `in-n` takes one wire of any type (a brand too) and output `out-n` sends exactly the same items on, so a list stays a list and a single item stays single. `get_flow` lists each Router row and its next free input.
- `edit_flow` (`connect`): wiring into a Router's old `items` input still works and lands on its next free row. Wiring out of a Router's `items` output is refused; use `out-n`.
- Saved flows open with their Routers moved onto rows in their saved order; a wire that took the old list now takes one wire per row where its input accepts several, else the first row.
- `edit_flow`: new `pasteNodes` action adds copies of nodes (with fresh ids) and the wires between them in one change, the same thing the canvas does on paste and duplicate.

## 1.10.4 (2026-12-10)

Tool calls reach PostHog. Every 1.10 call still works.

- `$mcp_tool_call` events are flushed once a streamed response has finished, not when the handler first returns. Before, a tool call's event was captured after the flush and stranded on the serverless instance, so only tool listings arrived.

## 1.10.3 (2026-12-10)

PostHog MCP analytics. Every 1.10 call still works.

- The server is instrumented with `@posthog/mcp` when a PostHog project token is configured: each tool call is sent to PostHog as `$mcp_tool_call` under the caller's Flock user id. PostHog also adds an optional `context` input to every tool so agents can say why they call it; tools ignore it.

## 1.10.2 (2026-12-10)

Split layouts fill their row with the photo. Every 1.10 call still works.

- `create_email_drafts` and `scaffoldSection`: `hero-split` builds its photo with `fillRow: {}`, so it is cropped at the sides to the height of the copy beside it instead of floating in space above and below. Turn it off with `edit_email` (`fillRow` unset) where a whole photo is wanted. `product` keeps its photo whole, since its short copy would crop the product itself.

## 1.10.1 (2026-12-09)

A fill-row image is cropped the moment an agent switches it on. Every 1.10 call still works.

- `export_email_html`, `send_test_email` and every screenshot (`preview_email`, draft and version previews): an image with `fillRow: {}` and no measured ratio is no longer shown whole until someone opens the editor. Its ratio is estimated from the document (the image column's width against the estimated height of the copy beside it) and the image is cropped to it, through the same signed proxy copy as a measured ratio. The estimate is never stored; the editor's measurement replaces it the first time the email is opened.
- `edit_email`: the `fillRow` description no longer says the image shows whole until the editor measures it.

## 1.10.0 (2026-12-09)

Shaped section dividers. Every 1.9 call still works.

- `create_email_drafts`: each draft takes an optional `dividers` (`auto`, `none`, `slant`, `curve`, `wave` or `zigzag`). Where two neighboring sections sit on clearly different backgrounds, a divider in that one style goes between them, up to three per draft. Omitted means `auto`, which picks a style and varies it across the drafts of one call.
- `edit_email`: new `addSectionDivider` edit puts a divider in the seam below a section, colored from the sections on either side. Image blocks gain an optional `divider` property that describes the shape; the email's image is drawn from it.

## 1.9.0 (2026-12-09)

Crops keep what matters in the photo, and an image can fill its row's height. Every 1.8 call still works.

- `edit_email`: an image block takes a new optional `focalPoint` (`{ x, y }`, each 0 to 1 across the whole image). Every automatic crop (a shape's proportion, `aspect`, `fillRow`) centres its window on it and stops at the image's edges, in the editor and in the cropped copy that `export_email_html`, `send_test_email` and previews point at. Without one, a crop centres across and sits on the upper third down, so a portrait cropped into a wider tile keeps the person's head instead of cutting it off.
- `edit_email`: an image in a column of a multi-column row takes a new optional `fillRow` (`{}`): the image spans its column and crops its sides to the height of the tallest neighbouring column. The editor measures the row and stores `fillRow.ratio`; until the email is next opened in the editor the image shows whole. When the row stacks on a phone, the image's height is capped at 420px (proportion kept) so it never becomes a screen-tall sliver.

## 1.8.0 (2026-12-09)

Drafts are composed like designed marketing emails, and images can hold a fixed proportion. Every 1.7 call still works.

- `edit_email`: an image block takes a new optional `aspect` ("1:1", "4:5", "4:3", "3:2" or "16:9"), shown as a centred crop. The editor and Apple Mail crop with CSS; `export_email_html`, `send_test_email` and previews point the src at a cropped copy, copying an outside image into Flock storage first, as for shapes. A shape that needs its own proportion wins, and a crop the user saved wins over both.
- `image-gallery` tiles are cropped to 4:5, and the `image-mosaic` lead to 1:1 beside two 4:3 tiles, so photos of different proportions make an even grid and the mosaic's two sides meet.
- `create_email_drafts`: a plain `hero` with an `imageSrc` and short copy stays a photo lead; with no photo it becomes `headline-product`, and longer copy becomes `hero-split`. Type on the photo (`hero-overlay`) is used only when the plan chooses it, and variations reach it last. The overlay scrim is 55% black.
- `create_email_drafts`: when the lead's button says something vague ("Learn more") and a later button to the same place is specific, the specific label is used for both. An overlay with no photo becomes `headline-product`. Eyebrows come only from the plan.
- `create_email_drafts`: sibling drafts never open on the same lead, and in a set of drafts an editorial split gets an `image-mosaic`, a headline-first draft a `feature-list`, and both a `quote-band` for a lone testimonial. Two neighbouring sections never share a layout.
- `create_email_drafts`: the lead's call to action is the main one. A closing `cta` section repeats it as a button, with the same label and destination, and a later button to the same place repeats its label. A content section's button with another verb to another place is set as a text link. At most two band sections, never two in a row.
- `create_email_drafts`: a closing `cta` whose headline repeats the lead's leads with its own support line instead, or is left out when it has nothing else to say.
- The `create_email_drafts` description and the `draft_email` prompt say how to compose a draft: lead, eyebrow, one action, surface and brand voice.

## 1.7.2 (2026-12-09)

Shaped images from outside hosts crop too. Every 1.7 call still works.

- `export_email_html` and `send_test_email`: a shaped image hosted outside Flock (a brand's CDN, a scraped page) is copied into Flock storage on export and the copy is cropped, so a circle is round in Gmail and Outlook too. Only public https images are copied (private and local addresses are refused, with size, type and time limits); if the copy fails the image keeps its original URL and the export still succeeds.

## 1.7.1 (2026-12-09)

Shaped images keep their shape. Every 1.7 call still works.

- `export_email_html`, `send_test_email` and previews: an image with the circle shape is cropped to its centred square, and an arch (`arch-top`, `arch-bottom`) to a centred 4:5 portrait, so a circle on a portrait photo is round instead of an egg. A crop the user saved in the editor always wins, pills and unshaped images are untouched, and the stored draft keeps its original image.
- `letter` template: the portrait is now a circle (it was an arch).

## 1.7.0 (2026-12-09)

Sections gain theme-level surface and spacing roles. Every 1.6 call still works.

- `edit_email` (and `get_edit_schema`): section properties accept two new optional fields. `surface` is `"ground"`, `"band"` (a tinted brand band that clearly differs from the page) or `"inverse"` (the deep brand color with light text). `spacing` is `"regular"`, `"roomy"` or `"spacious"`. Colors and padding come from the theme, and text on a band or inverse section is recolored to stay readable. An explicit `innerBackgroundColor` still wins over the surface color.
- `create_email_drafts` and `list_section_templates`: `quote-band` and `stats` now sit on the band surface, and `hero-overlay` takes its height from the spacious role instead of spacer blocks.

## 1.6.0 (2026-12-09)

A new section template and a change to how removals treat columns. Every 1.5 call still works.

- `create_email_drafts` and `list_section_templates`: new `image-mosaic` template, one large image on the left (60%) beside two stacked images on the right, with an optional short heading above. Params: `images` (exactly 3, alt text each) and optional `heading`.
- Removing a column's last block (through `edit_email` or any other path) now leaves that column in place as an empty slot when its row has other columns, instead of deleting the column. A row's only column still goes with the row. Empty slots never appear in exported or sent HTML, plain text or previews.

## 1.5.0 (2026-12-09)

New section templates, so `create_email_drafts` accepts four more `templateId` values and `list_section_templates` lists them. Every 1.4 call still works.

- `hero-overlay`: type set on a full-bleed photo under a dark scrim (caps eyebrow, display headline, one line, one CTA).
- `headline-product`: an oversized headline, then one large product image, a short line and one CTA.
- `letter`: a round portrait, a personal note and a signature, with no button.
- `quote-band`: one pull quote at headline size with a tracked caps attribution.

## 1.4.0 (2026-12-09)

New optional block properties that `edit_email` accepts through `updateBlockProperties` (see `get_edit_schema`). Every 1.3 call still works.

- Sections: `backgroundOverlay` (`{ color: hex, opacity: 0 to 0.85 }`), a scrim over the background image so a headline set on a photo stays readable. Where images are off, the section shows the solid scrim color.
- Text blocks: `letterSpacing` (px, -2 to 20), `lineHeight` (multiplier, 0.8 to 2.4) and `textTransform` (`"uppercase"` or `"none"`), applied to every heading and paragraph in the block.

## 1.3.0 (2026-12-09)

Three new tools (49 in all) and the server's first prompts. Every 1.2 call still works.

- `open_live_view` hands back the editor link for a draft (or the newest email) plus its preview link, and tells the agent to open it beside the chat, since the editor updates live.
- Brand notes: `get_brand_notes` and `save_brand_notes` (replace or append, 4000 characters). Notes ride along on brand kits and shape every future draft, review and flow run.
- Prompts that clients show as slash commands: `draft_email`, `review_and_fix`, `address_comments` and `import_and_rebrand`.

## 1.2.0 (2026-12-09)

Thirteen new tools (46 in all) and preview links. Every 1.1 call still works.

- Import: `import_email` turns email HTML or a view-in-browser link into an editable draft and lists anything that could not be carried over.
- Review: `list_personas`, `review_email` (1 credit, confirmed first), `list_findings` and `resolve_finding`. Findings carry `suggestedEdits` that `edit_email` accepts as they are. The editor and the MCP share one review runner.
- Versions: `list_versions`, `preview_version`, `undo_edit` and `restore_version` (confirmed first; restoring adds versions and never deletes history).
- Comments: `list_comments`, `add_comment`, `reply_to_comment` and `resolve_comment`. Replies are marked as from Claude.
- Every result that shows an email also returns `previewUrl`, a private 7-day link that opens the current draft in a browser, for clients that cannot show images. Needs `FLOCK_PREVIEW_LINK_SECRET` on the web app.

## 1.1.0 (2026-12-09)

Sign-in and the rest of the Flock surface: 33 tools, up from 12. Every 1.0 call still works.

- Sign-in: MCP clients connect with OAuth (dynamic client registration, PKCE, resource indicators). Access tokens are bound to `/api/mcp`, carry the `flock` scope and stop working when the person signs out or disconnects the app on `/mcp/connect`. Pasted tokens still work.
- Emails and drafts: `list_emails`, `rename_email`, `rename_draft`, `duplicate_draft`, `delete_draft`, `delete_email` and `export_email_html`.
- Brands and themes: `list_brands`, `use_brand`, `list_themes` and `apply_theme`.
- Content studio: `list_images`, `rename_image` and `delete_image`.
- Flows: `list_flows`, `get_flow`, `create_flow`, `edit_flow`, `run_flow`, `get_flow_run` and `delete_flow`. Runs use the same server code as the canvas.
- Deletes and paid flow runs return `confirmation_required` with a preview and a one-time `confirmationId`; call again with it to go ahead.
- Errors read `Error <CODE>: <message>` with a `Next:` step, and carry `{ code, message, next }` in structuredContent.
- Optional `idempotencyKey` on `generate_images`, `scrape_brand`, `create_email_drafts`, `upload_image`, `duplicate_draft`, `create_flow` and `run_flow` replays the first result for 30 minutes.
- List tools page with `cursor` and `nextCursor`. List and outline tools declare an `outputSchema`.
- `create_email_drafts` no longer reports sections it added itself as left out.

## 1.0.1 (2026-12-09)

- Slow tools stream live progress (`notifications/progress`) when the client sends a progressToken: plain-language steps from `PROGRESS_STEPS` in `progress.ts`, a step total, and a heartbeat every 4 seconds with the time elapsed during long waits.

## 1.0.0 (2026-12-09)

First production release. On by default; set `FLOCK_MCP_ENABLED=false` to turn it off.

- Brand and content: `scrape_brand` and `read_web_page`.
- Drafts: `create_email_drafts`, `list_section_templates`, `preview_email` and `get_email_outline`.
- Editing: `edit_email` and `get_edit_schema`.
- Sending: `send_test_email`, only to the signed-in person.
- Images: `generate_images`, `apply_image` and `upload_image`. Generated candidates wait in Vercel's Runtime Cache for 30 minutes and only the applied one is stored.

## 0.1.0 (2026-12-08)

Development slice behind `FLOCK_MCP_ENABLED=true`.
