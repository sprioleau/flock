---
name: flock-lifecycle-flows
description: Plan and build multi-email lifecycle sequences in Flock (welcome, launch, re-engagement and abandoned-cart series) with cadence, one goal per email and a subject line progression. Use when someone asks for a series, sequence, drip, onboarding emails, nurture or automated emails rather than a single send.
---

# Build a lifecycle sequence in Flock

A sequence is several emails that each do one job, in order, with a reason to open every one. Flock designs the emails and can generate their copy and images in bulk; the person's email service sends them, sets the delays and handles the triggers. Say that early so nobody expects Flock to schedule sends.

Work through the `flock-email-campaign` skill for each email's design. This skill covers what is different about a series.

## 1. Pick the sequence and confirm the plan first

Match the request to one of the four patterns in `references/sequences.md` (welcome, launch, re-engagement and abandoned cart). Then post a plan as a short table before building anything:

| # | Sends | Goal | Subject | CTA |
| --- | --- | --- | --- | --- |
| 1 | On signup | Deliver the promised welcome | ... | ... |

Get a yes or changes on the plan. Editing a table costs nothing; rebuilding five emails does not.

Brief questions specific to a series:

- What triggers it (signup, cart left, 60 days inactive, launch date)?
- What stops it (a purchase, a click, an unsubscribe)? Later emails should assume the reader has not done the goal yet.
- Is there an incentive, and in which email does it first appear? Hold discounts back for later emails so early ones are not discounted by habit.

## 2. Rules that make a series work

- **One goal per email.** Each email moves the reader one step. If an email has two goals, split it.
- **Subjects progress.** Read the subject lines top to bottom: they should tell a story (welcome, then value, then proof, then nudge). No two should open with the same word.
- **Preheaders carry the second thought.** Never repeat the subject.
- **Consistent frame, different hero.** Same brand kit, header and footer so the series is recognizable; a different hero and angle per email so each feels new.
- **Escalate gently.** Urgency and incentives grow toward the end of a series, never in the first email of a welcome.
- **Respect the stop.** Write later emails so they still make sense to someone who skipped earlier ones.

## 3. Map it onto Flock

Make **one Flock email per step**, named so the series sorts in order: `Welcome 1 of 4: Hello`, `Welcome 2 of 4: Best sellers`. Use drafts inside each email for alternatives of that step, not for different steps.

1. `scrape_brand` once (or `list_brands` to reuse a kit); pass the same `brandKitId` to every `create_email_drafts` call so the series matches.
2. `read_web_page` on each page the series points to (home, best sellers, the product, the cart or pricing page).
3. For copy in bulk, consider a flow: `create_flow` with the `campaign-copy-kit` recipe turns one brief into subject lines, preview text and body copy in the brand's voice. Edit the brief with `edit_flow` for each step, then `run_flow`. A run costs credits: it returns a price first, show it and wait for a yes.
4. For matching heroes across the series, the `hero-banner` recipe crops a headline and image to 1200 by 600 with the logo; `consistent-character` keeps a mascot the same across scenes; `product-in-poses` and `clean-product-shot` help abandoned-cart and launch emails. These cost credits too.
5. Create each step with `create_email_drafts` using the copy you settled on and the page's real facts. One draft per step is usually right; offer alternatives only for the step that matters most (usually email 1).
6. Share every `previewUrl` in the plan table so the person can open each email. Offer the live editor as the campaign skill describes.

`list_emails` with a search such as `Welcome` finds the series again later.

## 4. Hand over

End with the plan table filled in with each email's preview link, subject and preheader, plus:

- The trigger, delays and exit conditions to set in their email service.
- `export_email_html` for each email when they are ready to load it.
- A note to set each email's subject and preview text in the Flock editor or in their email service.
- An offer to run the `flock-email-review` checks on every email in the series, especially email 1.
