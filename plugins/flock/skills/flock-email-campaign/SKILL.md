---
name: flock-email-campaign
description: Plan and design a single marketing email in Flock, from brief to on-brand drafts the person can see and edit. Use when someone asks for a campaign, announcement, launch, promo, newsletter or any one-off email, especially when they give a website or a page the email is about.
---

# Design a campaign email in Flock

Flock's tool descriptions already say how each tool works. This skill is about the judgment around them: what to ask, how to make drafts worth choosing between, how to keep the person looking at the real email and when to stop.

## 1. Get just enough brief

Start from what the person already said. Ask only for what is missing and would change the email, in one short message, never a questionnaire. The five that matter:

- **Audience:** who opens this (new subscribers, customers who bought, lapsed users).
- **Goal:** the one thing a reader should do or feel afterward.
- **One CTA:** the single action and where it goes. If they list several, ask which one leads.
- **Offer:** the discount, deadline or hook, stated exactly as it will run.
- **Date:** when it sends, so seasonal copy and countdowns line up.

If a page URL answers most of these, read it first and ask afterward. See `references/brief-questions.md` for follow-ups and defaults you can assume out loud instead of asking.

## 2. Ground it in the brand and the page

1. `scrape_brand` on the company's site. If they already have a kit (`list_brands`), reuse it. Scraping takes up to two minutes: say so before you start.
2. `read_web_page` on the page the email is about (product, launch post, sale page). Without a page, ask for one or for the copy itself.
3. Pull the real headline, claims, prices, dates and names from the page. Quote them; do not paraphrase facts into new ones. If the page lacks something the email needs (a deadline, a code), ask rather than invent it.
4. Call `get_brand_style_docs` and follow its email-design.md and image-style.md when you pick sections and photos.

### Learn from campaigns they already sent

When the person has past emails (HTML, view-in-browser links or exports), learn their style before drafting, so new emails look like theirs and not like a template:

1. `import_email` each one. Pass the first import's `emailId` to the rest so they sit side by side on one canvas, and tell the person they can open it to see them.
2. `analyze_campaigns` on that email. Read the digest for what recurs, and look at every screenshot: many brands bake their design into full-width images, and only the pictures show the type, colour, photo crops and shapes.
3. `get_brand_style_docs`, then `save_brand_style_docs` with both docs rewritten whole: a "Campaign Patterns" section in email-design.md (opening, section order, section kinds by Flock template name, photo shapes, buttons, headline case, length) and the photography in image-style.md. Write only what two or more campaigns show.
4. If the campaigns are image-sliced (the digest says so), rebuild each module worth reusing first: `inspect_slices` on its slices, then `rebuild_slices` with the band color, the photos and lettering cut out, every other word retyped and the button rebuilt. Check the screenshot against the original.
5. `save_brand_component` for each recurring module the digest lists (its `documentId` and `sectionIds`), named the way a designer would and with when to use it.
6. Show the person what you saved. For a new email for that brand, `list_brand_components` and build it with `create_brand_draft` on the same email as the references, so the person sees it beside them: the brand's own modules in its usual order, new copy at about each sample's length, new photos in every photo slot (`list_images` with the band's `color` finds photos that sit well on it; where the brand animates, `animate_images` makes the GIF). Use catalog sections only for a module the brand has none for. Every later draft, review, generated image and the in-app agent also follow the saved docs.

## 3. Draft one to three genuinely different options

Default to three drafts for a new campaign, one when the person has a clear picture. `create_email_drafts` takes them in one call; check `list_section_templates` for exact params first.

Make each draft a real alternative, not a recolor. Vary at least two of these:

- **Angle:** what the email leads with. Benefit ("Sleep through the night"), urgency ("48 hours left"), story ("How Maya cut her commute"), social proof ("Join 12,000 teams") or curiosity.
- **Structure:** hero plus single CTA, feature grid, product row, long-form letter, stats band or testimonial-led.
- **Hero:** product photo, lifestyle image, bold type with no image or a page screenshot.

Name drafts by their idea ("Urgency: 48 hours", "Story: Maya") so the person can say which one they like. Keep the same facts and CTA destination across all of them.

Also write a subject line and preheader for each draft and show them in chat (subject under about 45 characters, preheader 40 to 90 that adds to the subject instead of repeating it). Flock stores one subject and preview text per email, set in the editor; offer them as text the person can paste and pass the subject to `send_test_email`.

## 4. Always show the email

Every draft and edit result carries a screenshot and a `previewUrl`.

- Show the screenshot when your client can display images.
- Always give the `previewUrl` as a plain link too. A terminal cannot show images, so the link is how that person sees the email. The link is private and lasts seven days.
- Offer to open the live editor: in your host's built-in browser if it has one, with `open_live_view` if that tool is available or with `open <editorUrl>` on a Mac. The editor updates live as you edit, so the person can watch changes land.

Never describe a draft as done without the person having had a way to see it.

## 5. Iterate in place

1. `get_email_outline` for block ids before the first edit on a draft.
2. Batch related changes into one `edit_email` call: it is one undoable step in the editor's history.
3. Before a risky rewrite, `duplicate_draft` so the original survives. `undo_edit` steps back your own last change.
4. After each round, share the new `previewUrl` (or screenshot) and say in a line what changed.
5. If the person edits in the editor too, re-read the outline before your next edit; their changes win.

When they prefer one draft, offer to delete the others with `delete_draft` only if they ask; drafts are cheap to keep.

## 6. Images

- Reuse first: brand homepage images, the page's lead image or `list_images` from their content studio. `apply_image` with an `imageUrl` costs nothing.
- `upload_image` for an image they have.
- `generate_images` costs credits per image. Before calling it, say how many images and the credit cost and wait for a yes. Show the candidates, then `apply_image` the one they pick; the rest are discarded after 30 minutes.
- Every image needs alt text that says what it shows, not "image" or the file name.

## 7. Test send

`send_test_email` sends only to the signed-in person's own address. Offer it once the draft is close; it is the best way to check rendering in their real inbox. Never offer to send to anyone else; Flock does not send to lists. For their email service, `export_email_html` returns the final HTML.

## 8. Finish with a short checklist

Before calling it done, run the quality bar in the `flock-email-review` skill, then hand over a checklist like this:

```
Draft: <name>  Preview: <previewUrl>
- Subject (38 chars): ...
- Preheader (72 chars): ...
- One CTA: "Shop the sale" -> https://...
- Facts checked against <page URL>
- Images have alt text
- Checked at mobile width
- Test sent to you: yes / not yet
Next: set subject and preheader in the editor, export HTML or schedule in your email service.
```
