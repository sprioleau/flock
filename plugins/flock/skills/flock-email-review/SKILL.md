---
name: flock-email-review
description: Check a Flock email draft against a quality bar before calling it done, run Flock's persona review, apply its suggested fixes and work through review comments. Use when someone asks to review, QA, proof, polish or finalize an email, asks "is this ready to send?" or wants feedback or comments on a draft addressed.
---

# Review a Flock email before it ships

Three sources of feedback, cheapest first: your own pass against the quality bar (free), Flock's persona review (costs a credit) and comments people left in the editor (free). Do them in that order unless the person asks for one specifically.

Find the draft with `list_emails` if you do not already have its id.

## 1. Your own pass: the quality bar

Read the structure with `get_email_outline` and look at the email with `preview_email` at desktop and again at `mobile` width. Check:

- **Subject and preheader.** Subject about 30 to 45 characters, front-loaded. Preheader 40 to 90 characters that adds to the subject. Flock keeps both on the email (set in the editor), so ask what they are if you cannot see them and pass the subject to `send_test_email`.
- **One primary CTA.** One button that matters, repeated at most once lower down for long emails. Other links are text. Button text says the action ("Shop the sale"), not "Click here".
- **Links.** Every button and link has a real https destination that matches its words. No placeholders like `#` or `example.com`. Check the footer has unsubscribe and address placeholders the email service fills.
- **Alt text.** Every meaningful image has alt text that says what it shows or what it says if it is text in an image. Decorative images can have empty alt. The email must still make sense with images off.
- **Contrast.** Body text and button labels readable against their backgrounds (aim for 4.5:1, 3:1 for large headings). Watch light grey text and text over photos.
- **Dark mode.** `preview_email` has no dark mode setting, so reason about it: logos on transparent backgrounds that are dark will vanish on dark backgrounds (use a version with a light outline or a solid backing), avoid pure white boxes that turn into glaring blocks and do not rely on color alone to carry meaning.
- **Mobile.** At mobile width: headline does not wrap into a wall, buttons are thumb-sized, columns stack in a sensible order, no tiny text (aim for 14px body at least).
- **Facts.** Prices, dates, names and claims match the source page. Re-read it with `read_web_page` if unsure.
- **Length and focus.** Everything above the first CTA earns its place.

Fix what you can directly with `edit_email`, batching related fixes into one call. Report the rest as questions.

## 2. Flock's persona review

`review_email` has Flock's personas (such as Tone Police and Styling Recommender) read the whole draft and return findings tied to block ids, the same review the editor shows.

1. `list_personas` if the person wants specific reviewers; otherwise use the defaults.
2. A review costs 1 credit. The first call returns `confirmation_required` with the price. Tell the person the cost and which personas, wait for a yes, then call again with the `confirmationId`. Never confirm on their behalf.
3. Read the findings back grouped by persona, short: the finding, the block and whether it has a suggested fix.
4. Ask which to apply, or apply all that have `suggestedEdits` if the person said "fix everything".
5. To apply one: pass its `suggestedEdits` unchanged as the edits of `edit_email`, then `resolve_finding` with `applied`. Do not rewrite the suggested edits; if you disagree with one, say so and let the person choose.
6. Findings without `suggestedEdits` are advice: make the change yourself with `edit_email` or `resolve_finding` with `dismiss` when the person does not want it (the persona will not raise it again).
7. Stale findings point at blocks that changed since; re-run the review only if the person wants a fresh read, since it costs another credit.

`list_findings` shows findings from earlier reviews and the editor's own checks without paying again.

## 3. Comments from people

1. `list_comments` with the `emailId` for every draft or the `documentId` for one. Open threads come first.
2. Summarize them as a numbered list: who, which block, what they asked. Group duplicates.
3. For each one you can act on: make the change with `edit_email`, then `resolve_comment` with `resolved` and a one-sentence reply that says what changed.
4. If a comment needs a decision (taste, a fact you cannot check, two reviewers disagree), do not guess: `reply_to_comment` with the question and ask the person in chat.
5. If no change is needed, `resolve_comment` with `dismissed` and a reply that says why, only after the person agrees.
6. A block id can be stale if the block was removed; check with `get_email_outline`.

Replies post under the signed-in person's name, marked as from Claude. Keep them short and factual.

## 4. Close out

- Share the updated `previewUrl` and say what changed in a few bullets.
- If many edits went in, `list_versions` shows the history; `restore_version` can go back (it asks for confirmation and keeps history).
- Offer `send_test_email` to the person's own inbox for a final look in a real client.
- Report the result as a pass list: each quality bar item marked done, fixed or open with a reason. Do not call the email ready while an item is open without saying so.
