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

Skills in the conversation are routed by the regex fallback (`routeMarkupSkills`) because the Clef router is a network call. Every edit script in the fixture is compiled by the real edit compiler, so the fixture cannot drift from the grammar.

## Running it

```bash
pnpm --filter web bench:tokens
```

This writes `bench/results/scoreboard.json` and `bench/results/scoreboard.md`. Commit both when they change. The script runs under vitest because that already resolves the app's path aliases and stubs.

## The ratchet

`bench/budgets.json` holds the current value of each headline metric: static instructions, core tool declarations, worst-case tool declarations, mean markup document, mean brand block and conversation cumulative input tokens. Every budget is a ceiling. The cache metric is the conversation input outside the stable prefix, in tokens. The prefix share is reported but not ratcheted, because it falls whenever the prefix itself shrinks.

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
