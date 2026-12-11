# Flock design ideas (unbuilt)

A running list of design and product ideas raised in Flock work sessions that are not built yet, or only partly built. Add to it whenever a session parks an idea for later. When an idea ships, move it to **Shipped** at the bottom with the PR number.

- **Status:** `unbuilt` or `partial` (with what exists today)
- **Who:** `owner` when San'Quan raised it, `agent` when a session proposed it
- Checked against `main` at `2f40d6c` on 2026-12-11

## Image editing and Content Studio

The thesis: images make or break marketing emails, so Flock should give people and agents (through the UI and the MCP) easy ways to make decent or compelling imagery and grow those tools over time.

| Idea | What it is | Who | Status |
| --- | --- | --- | --- |
| Layered image editor | A small layer tool for one email image: background image, overlay layer with blend modes, text and logo layers, shapes (including rounded corners) and presets. Each layer stays editable until export. Possibly its own purpose-built surface rather than part of Flows. | owner | unbuilt. Compose places one logo and one text line (`packages/flows/src/model.ts`) |
| 9-point anchors for text, logo and image | Anchor text and logo to any of 9 spots like the crop origin control in the email editor's image panel. The same could apply to the image itself. | owner | partial. Main has 4 logo corners and top, center or bottom text |
| Text controls on images | Font family and style, left, center or right align, text box width so it wraps, line height and size. Brand font as a choice next to Sans, Serif and Display. | owner | partial. In progress on `flows/compose-preview` (PR 47); brand font not started |
| Visual judge for text placement | A vision check that looks at the photo and places overlay text where it reads well. | owner | unbuilt |
| Content Studio page | A full page next to the editor and Flows. First an asset hub (images, brand assets, flow outputs), then the layer canvas. Flows keeps a small preview with "Open in Content Studio". | owner + agent | unbuilt |
| Edit image modal in the email editor | Hand placement of logo and text overlays on an email image, saved as a recipe next to the flattened image so it reopens with layers. | owner + agent | unbuilt |
| Live text vs baked text | Live HTML text over a background image by default; baked text only when it must look identical everywhere, with the recipe kept for re-editing. | agent | unbuilt |
| Agent edits image recipes | "Put the logo bottom right and make the headline white" changes the recipe and re-renders, through chat and the MCP. | owner | unbuilt |
| Product image enhancement in brand style | Several art-directed versions of a product image based on the brand's image style. | owner | partial. 4 product-shot presets in `apps/web/src/lib/product-shot/presets.ts` |
| Redesigns make product shots on their own | A chat redesign turns product UI or photos into framed hero shots without being asked. | agent | partial. Available on command only |
| Light and dark split product shots | When dark mode is the selling point, show one UI region split light and dark. | owner | unbuilt |
| Typography as graphics | Big bold or rotated display type rendered server-side (sharp) to PNG or SVG, served like dividers (a `/t/v1` endpoint). | owner | unbuilt |
| Multi-shot product storytelling | Sections built for 5 or more shots of one product, as strong brand emails do. | agent | unbuilt |
| Consistent-character shoots into email | One subject in 5 poses with the product composited in, dropped into an email. | owner | partial. Recipes exist in `packages/flows/src/recipes.ts`; no handoff to email |
| Remove background node | Model transparency first, green-key cutout as fallback, judged on zoomed edge crops. | agent | unbuilt |
| Semantic image search | Embed every library image so the agent picks imagery by meaning instead of file name. | owner | unbuilt. Parked by the owner until they share the Convex docs |

## Flows

| Idea | What it is | Who | Status |
| --- | --- | --- | --- |
| Two-way linking between emails and flows | An Email node (or a link from Output) ties a flow image to an image slot in a draft, with linked and unlinked states shown in both places and a "Review update" step. | owner | unbuilt |
| One-click "Use in draft" | Send a generated image straight into a draft without going through the Library. | owner | unbuilt |
| Bring your own inference through the MCP | People's own agents make images or copy and hand them to a flow; the canvas shows which model or subscription made each result. | owner | unbuilt |
| Simple mode | A form view of a flow for people who don't want the node canvas. | agent | unbuilt |
| Node descriptions behind an info icon | Progressive disclosure for node blurbs in the node bar. | owner | unbuilt. Rows show a one-line blurb today |
| Node library polish | Learn from established node-library layouts (search, categories, previews) for a more polished node bar. | owner | partial. 5 category flyouts shipped in PR 28 |
| Release only unwired nodes from groups | Only nodes with no wires to other group members can be dragged out of a group. | owner | unbuilt. Release is by position only (PR 35) |
| Figma-like autosave | Clear save state and block closing the page until saves finish. | agent | unbuilt |
| Shareable view-only flow links | A read-only link to a flow now that flows are owner-only. | agent | unbuilt |
| Guest flows move to the account on sign-up | Flows transfer on claim the way drafts do. | agent | unbuilt. `convex/authMigration.ts` has no flows handling |
| Claim-deadline reminder email | "3 days left to claim this canvas" email for guests who left an address. | owner | partial. In-app countdown only |

## Email editor

| Idea | What it is | Who | Status |
| --- | --- | --- | --- |
| Images-blocked preview | Preview mode where images become boxes showing alt text, next to desktop, mobile and dark. | agent | unbuilt |
| Template gallery by vertical | Starter templates by industry (ecommerce, beauty, fashion, tech, nonprofit, education) plus save-as-template per brand. | owner | partial. Saved sections only (`convex/savedSections.ts`) |
| Sections that arrive filled | A new section pulls an unused Content Studio image plus copy written for it. | agent | partial. Library previews use recent images |
| Decorative building blocks | Scalloped edges, decorative strips, icon trust rows, framed offers and badges. | agent | unbuilt. Slanted, wave and zigzag dividers exist |
| Dividers follow theme changes | Recolor existing dividers when the theme changes instead of a manual "Match sections". | agent | partial |
| Dividers shaped across full-width bands | Shape the divider edge to edge on wide screens, not only inside the 600px column. | agent | partial |
| Smarter click-to-add with nothing selected | Don't append to the last section (often the footer) when nothing is selected. | agent | unbuilt |
| Canvas pans while dragging zoomed in | Dragging a block from the panel while zoomed in pans the canvas sideways. | agent | unbuilt |
| Image mosaic keeps screenshots whole | Wide UI screenshots stay uncropped in the mosaic layout. | agent | partial |
| Desktop and Mobile labels | Small labels over each frame in side-by-side view. | agent | unbuilt |
| Conditional sections | Sections only some recipients see, set by a rule. | agent | unbuilt |
| Locked coded campaign mode | Hand-written HTML imports as a locked campaign. | agent | partial. HTML import exists |
| Pre-send checks set to off, warn or block | Team-level rules that gate sending. | agent | partial. Compatibility QA exists in `packages/email-sdk/src/qa/` |
| Right-to-left emails | Layout and text direction support for right-to-left languages. | agent | unbuilt |
| Section patterns from great emails | More pre-built sections modelled on strong brand emails: annotated product shot, peek carousel row, circle cut-out menu list and framed story card. | owner | partial. Shapes, mosaic, bands and type on photos shipped |
| Group-level intent for draft groups | A draft group carries a theme or audience label that new drafts in it default to, never overwriting content without an explicit action. | agent | unbuilt. Groups and regions shipped |
| Themes as editable entities | Named custom themes, shuffle with contrast by construction and palette edits that repaint existing blocks through color tokens. | owner | partial. Fonts, voice labels and logo prompts shipped |

## Section templates (Email Love parity)

From the parity study against Email Love's open-source component library (`email-love/email-love-sdk`, 42 curated components). Ranked by value. The full study is the doc "Flock vs Email Love: component parity gaps".

| Idea | What it is | Who | Status |
| --- | --- | --- | --- |
| Product grid template | 2-up and 3-up grid of 2 to 6 products: square image, name, price and a small button each, optional star rating. Stacks to one column on phones. | owner + agent | unbuilt. `product` shows one item; `image-gallery` has no name or price |
| Comparison template | Two options side by side over 2 to 6 rows, each cell a check, a cross or a short value, with optional pictures, prices, a highlighted column and a "full comparison" link. Stays side by side on phones. | owner | unbuilt. `pricing` shows one plan |
| Offer with code template | Eyebrow, big offer line, discount code in a bordered box, small-print terms and a button. Spend-more-save-more tier tiles as a variant. | agent | unbuilt. `cta` has no code box or terms |
| Picture cards template | 2 to 6 image-led cards, each a picture, title, line and link. | agent | unbuilt. `image-gallery` has no titles; `feature-columns` has no images |
| Trust line template | One line of proof: star rating with review count, guarantee, certification and up to 4 badge images. | agent | unbuilt |
| Bundle or offer items template | What a bundle includes, each item with its value, struck-through prices kept. | agent | unbuilt |
| Steps template | 2 to 4 numbered steps, each a picture and a short line. | agent | unbuilt. `feature-list` has no numbers or pictures |
| People template | 2 to 6 portraits with name and role. | agent | unbuilt |
| Icons in feature lists | An icon slot per row in `feature-list` and per tile in `feature-columns`. | agent | unbuilt |
| Announcement bar template | Slim color band above the header with one line and a link. | agent | unbuilt |
| Phone controls per row | Stack on phone, reverse on phone and column widths per row. Per block: show on phone or desktop only, phone padding, font size and full-width buttons. | agent | partial. Rows with running text stack automatically at 480px (`packages/email-sdk/src/render/mobile.ts`) |
| Optional parts | A switch per part (heading, price, link) that turns it on or off after drafting, with a default per template. Lets one template cover more variants. | agent | partial. Params can be left out at compose time only |
| Field limits shown to agents | A max length per template field (heading 60, button 25) in the schema so drafts fit before fitting kicks in. | agent | partial. Headline fitting steps sizes down |
| Rich column content | Table, accordion and carousel blocks inside a column. | agent | unbuilt |
| Two-step template choice | Planner picks a category, then a template, so the catalog can grow without choice overload. A decision model could make the first pick. | owner + agent | unbuilt |

## Dark mode and rendering

| Idea | What it is | Who | Status |
| --- | --- | --- | --- |
| Dark styles in exported HTML | `prefers-color-scheme` rules plus Outlook.com `[data-ogsc]` and `[data-ogsb]` twins, brand-set dark colors and a "force light" export option. | agent | unbuilt |
| Dark logo protection | Swap to a dark-mode logo where supported and put a light plate behind it where not. | agent | unbuilt. Logo variants are stored but unused |
| Contrast guard on dark export | Enforce 4.5:1 contrast on dark-mode colors at export. | agent | partial |
| No base64 images in emails | Schema-level guard so an email never sends with inline base64 images. | owner | partial. Previews stay in memory; no guard |
| Proxy fallback | Sent images depend on flockto.email and `IMAGE_PROXY_SECRET`; plan a fallback and safe key rotation. Move old baked crops onto the proxy. | agent | unbuilt |

## Agent, chat and MCP

| Idea | What it is | Who | Status |
| --- | --- | --- | --- |
| Dictate design changes by voice | Speak how the email should look and the agent edits it. | owner | unbuilt |
| Preference loop for style docs | When preferences emerge, Flock proposes edits to `image-style.md` and `email-design.md` for the human to approve. | owner | unbuilt |
| Voice-note grading for the judge | Free-form spoken notes on emails become judge criteria. | owner | unbuilt |
| Named design moves plus judge before showing | A catalog of 8 to 12 named composition moves and a judge pass that gates drafts before display. Judge fixes apply right away on new drafts. | agent | partial. Judge exists in `apps/web/src/app/api/design-judge/` |
| Campaign authoring ("plan my launch") | A brief becomes a sequence plan, then several drafts in one group with a shared visual thread. | owner + agent | partial. Draft groups and the lifecycle skill exist |
| Bring your own context | Users' agents feed in images, PDFs and docs that Flock reasons over. | owner | partial. `upload_image` and `read_web_page` exist |
| Agent opens a browser beside the chat | The MCP opens the live email in the client's in-app browser or a Playwright browser. | owner | partial. `open_live_view` returns a link only |
| Subject line and preheader tool | An MCP tool that sets both. | agent | unbuilt |
| Agent adds an image block and generates into it | One request, not two. | agent | partial. Needs an existing block |
| Apply-only storage for chat image generation | Store only applied images, as the editor panel does. | agent | unbuilt |
| Backend loads drafts by ID | The client sends draft ids and the server returns edit lists for one or more drafts. | owner | unbuilt for chat |
| Fewer tokens and model calls per turn | Trim tool schemas, skip the "Done." follow-up call, batch edits, cheaper two-column path, measure the skills plus code-mode hybrid. | owner + agent | partial |
| Model failover | Retry with a second provider on quota or overload errors. | owner + agent | unbuilt |
| Fast routing for skills and review gates | A fast classifier picks chat skills and gates the design judge. | owner | unbuilt |
| Agents tab in Settings | Connected agents and MCP access in Settings. | agent | unbuilt |
| Email from a reference image | Hand the agent a screenshot or design and get a matching editable email. | owner | unbuilt |
| Suggested next prompts | Short 3 to 5 word follow-ups from the main agent that expand into a full prompt when picked. | owner | partial. Persona suggestions hand off a prompt; the main chat offers none |
| Bring your own Claude subscription | Optionally run Flock's agent on the person's own Claude account instead of the default models. | owner | unbuilt |
| Cloudflare text models | Free Workers AI text models through the AI SDK for more testing headroom, as one link in a fallback chain. | owner | partial. An OpenRouter fallback exists |
| Agent dashboard and marketplace | A URL-addressable home for personal, official and community agents with install and use flows. | owner | unbuilt |

## Growth, docs and distribution

| Idea | What it is | Who | Status |
| --- | --- | --- | --- |
| Landing page | Explains Flock before the editor, with bento layouts, the why, credits and a GitHub link ("open source, not open contribution"). | owner | unbuilt. See also `docs/landing-page-later.md` notes on the Mac |
| MCP docs site | Public docs listing tools and capabilities on a free docs framework. | owner | unbuilt |
| Official plugin directory listings | Listings in the Claude and ChatGPT or Codex directories. Needs privacy and terms pages and a reviewer login. | owner | partial. Self-hosted plugin in `plugins/flock` |
| Vertical presets and public showcase | Presets the agent reads plus a public gallery. | owner + agent | unbuilt |
| Starter credits for new visitors | 5 credits buy one 3-credit image; decide a better starting amount. | agent | unbuilt |
| Pick your own cursor color | Collaborators choose their cursor color in Profile. | agent | partial |
| Launch video and how-to video | A launch video and a recorded how-to demo with a large cursor, captions and zooms. | owner | partial. Uncommitted work only, nothing on main |
| Homepage as a shared live room | Visitors land in one shared studio room and watch humans and agents collaborate, with login still reachable. | owner | partial. First visits open a demo-brand canvas, not a shared room |

## Sending and channels

| Idea | What it is | Who | Status |
| --- | --- | --- | --- |
| Push to ESPs | Export to Klaviyo, Braze or Customer.io as an editable template with timing. | agent | unbuilt |
| Custom sending domains | Add mail.brand.com through the Resend Domains API and verify DNS, or connect your own key. | owner | unbuilt |
| Unsubscribe and compliance | List-Unsubscribe headers and a real postal address for real sends. | agent | unbuilt |
| Scheduled sends and automation flows | Node-based send logic with timing and lifecycle playbooks. | owner | unbuilt |
| SMS, MMS and WhatsApp | Channel renderers on a shared document or a campaign object. | owner | unbuilt |

## Platform and cost

| Idea | What it is | Who | Status |
| --- | --- | --- | --- |
| Sweep unused stored images | A job that deletes generated, uploaded or replaced images no draft uses, for signed-in accounts too. | owner | unbuilt |
| Protect value with limits and tiers | Rate-limit the MCP and API, credit-gate the heavy tools and pick a license. | owner + agent | partial. Credits exist; no license or tiers |

## Shipped

Move ideas here when they land, with the PR number.
