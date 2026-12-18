# Where an edit turn's input tokens go, and what to cut

Measured 2026-12-15 on `gemini-3.5-flash-lite`, markup level 1, with the opt-in bench capture (`BENCH_CAPTURE_FILE`, `BENCH_CONVERSATIONS`; see apps/web/bench/README.md). Tokens are o200k_base, the token bench's counter. Gemini's `promptTokenCount` is 1.042 × o200k (1.017 to 1.073 per call) once thought signatures are left out; thought signatures are sent but not billed.

Per-call data: `edit-turn-breakdown.json` in this folder ("before" is the allbirds capture on the current prompt; "after" is a run with a skill-text cut that was later reverted, see the end).

## Breakdown of one edit turn

Allbirds conversation, mean per turn. A turn took 2.25 model calls: the edit request, the auto-continued request that writes the reply, and repairs. Every call resends everything.

| Part | Tokens per turn | Share |
| --- | --- | --- |
| System instructions (3,654 per call × 2.25) | 8,222 | 36% |
| Tool declarations: core 1,008, routed skill tools 5,198 | 6,206 | 27% |
| Document view (first request only) | 3,066 | 13% |
| Brand reference block (1,199 per call) | 2,698 | 12% |
| Routed skill text (tool descriptions repeated, section catalog) | 1,313 | 6% |
| History: user 170, model text 111, tool calls 591, tool results 475 | 1,346 | 6% |
| Loaded-skills line and config | 44 | 0% |
| **Total** | **~22,850 (23,845 as Gemini counts)** | |

The first request of a turn is about 13.5K and the continuation about 10.1K. The token bench's 3,650 + 670 count each part once; the real turn sends them 2.25 times, with skill tools the regex router turned on. The router fires on plain edits: "section", "header" or "hero" route layout (about 3.1K of tools), "link", "background" or "colour" route brand-and-style and "issue" or "check" route review-and-send. Seven of eight allbirds turns routed a skill; one used a skill tool.

## Caching

Gemini compares tool declarations before the system text. The same request sent twice was served 6,057 tokens from cache; the same request with one declaration appended to the END of the tool list was served 0. So any change in the active tool set wipes the whole cache.

| Calls (70, after the first of each conversation) | Calls | With a cache hit | Prompt tokens served from cache |
| --- | --- | --- | --- |
| Same active tools as the call before | 53 | 43 | 51% |
| Active tools changed | 17 | 4 | 16% |

With the tool set unchanged the prefix is byte-stable across steps and turns: no dates or ids early and the document view goes last. Implicit caching is still best effort (19% of identical-prefix calls got nothing) and is served in blocks of about 2K. On image turns the brand image-style block joins the first message, which changes it too.

The token bench now ratchets `conversationUncachedInputTokensToolsFirst` (51,551), which counts the prefix in this measured order and so sees tool-set changes; the older system-first metric cannot.

## Proposed cuts, ranked by tokens saved per edit turn

| Rank | Cut | Saves per turn | Risk |
| --- | --- | --- | --- |
| 1 | No separate reply request: the model writes its reply in the same response as the edit, or the client composes it | ~10.1K (~44%) | Medium. A prompt or UI change; the reply is written before the apply result is known, so a compile failure still needs a follow-up |
| 2 | Narrower skill routing for in-place edits: keep the cues for adding catalog sections, drop bare "section", "header", "link", "background" | ~5.9K, plus a stable tool set | Medium. A turn that does need scaffoldSection may cost a loadSkill step |
| 3 | Stable tool set for caching: skills stay on for the conversation once routed, or one fixed set | Tokens billed at the cache rate; estimated cached share ~41% to ~60% | Low to medium. The model sees more tools |
| 4 | Smaller document view when the edit names its target: outline plus the target block | ~2K | Medium to high. Edits like "match" or "move after" need the neighbours |
| 5 | Image-style block out of the first message | Only with cut 3 | Low, but it would drop the block from continuation requests |
| 6 | Smaller items: brand block draft-creation guidance (~0.5K, cacheable), lazy core tools (~1K), trimming history (~0.5K) | ~2K together | Low to medium |

## Tried and reverted: skill text without the repeated tool descriptions

Each routed tool's description was already in its declaration, so the skill text repeated it word for word. Leaving it out cut 430 to 930 tokens from each routed first request. The real-model rerun showed it was not a clear win:

- Edit success: unchanged at 23 of 26, but on different turns.
- Behaviour: changed. pa-1 replayed 3 times each: the old text answered with reply text and no edit call 3 of 3 times; the new text made the edit with no reply text 3 of 3 times. The patagonia turns then took 2 requests instead of 1.
- Mean input per turn: up 3% (20,865 to 21,495).

So it changes model behaviour and is not a measurement-only cut. It was reverted; it could come back with cut 1, which takes away the reply request it shifted.
