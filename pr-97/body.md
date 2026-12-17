<!-- claude-projects-attribution: {"github_login":"sprioleau"} -->
_Requested by **San'Quan** · [project thread](https://claude.ai/code/project/chan_01NyTAhEcgD8RirGnDnpQVY1?thread=cmsg_01NyTAhEcgD8RirGnDnpQVY1Lz7NX6DXAX3Kk7Dv2scXuX)_

## What this does

While the composer mic is on, Flock knows what you are pointing at. Say "copy **this** section into **this** draft" and each reference becomes a pill in the composer, bound to what the pointer was over when you said it. The referenced thing gets a marching outline on the canvas. When you send, the agent gets the exact ids, so it never guesses from coordinates.

First of two PRs. Option-drag copying between drafts comes next.

**References it understands**

| You say | It means |
|---|---|
| this / that section / this image / here | What the pointer dwelled on longest in the 700 ms before the word, at the level the noun asks for |
| the third one / the last email / draft two | Drafts in your viewport, in reading order |
| the one on the right | The neighbour of the draft you just mentioned, or the one under the pointer |
| the section with the blue background / the green one / the coral button | Colour match on backgrounds, inner fills and photos. Two or more matches ask "which one?" with numbered choices on the canvas |
| from the third email | Narrows a colour match to that draft |
| it | The last section or block mentioned |

## Demo

<!-- DEMO_VIDEO -->

<img src="https://github.com/sprioleau/flock/blob/24ca1060216d713bee75dc50b8935ddd665a95d6/.github/pr-evidence/voice-pointing-pills/demo-voice-pointing-pills.gif?raw=true" width="720" alt="Animated demo">

[Full quality MP4](https://github.com/sprioleau/flock/blob/24ca1060216d713bee75dc50b8935ddd665a95d6/.github/pr-evidence/voice-pointing-pills/demo-voice-pointing-pills.mp4?raw=true)

## Before and after

| Before (main) | After |
|---|---|
| <img src="https://github.com/sprioleau/flock/blob/24ca1060216d713bee75dc50b8935ddd665a95d6/.github/pr-evidence/voice-pointing-pills/before-main-dictated-plain-text.png?raw=true" width="420"> | <img src="https://github.com/sprioleau/flock/blob/24ca1060216d713bee75dc50b8935ddd665a95d6/.github/pr-evidence/voice-pointing-pills/01-dictated-copy-this-section-into-this-draft.png?raw=true" width="420"> |
| Dictation lands as plain text. "This" means whatever block happens to be selected. | "Copy this section into this draft" shows Section and Draft email pills, and both targets are outlined on the canvas. |

## Screenshots

| | |
|---|---|
| <img src="https://github.com/sprioleau/flock/blob/24ca1060216d713bee75dc50b8935ddd665a95d6/.github/pr-evidence/voice-pointing-pills/01b-composer-crop.png?raw=true" width="420"><br>The composer with pills inline in the dictated sentence. Each pill shows the type and a colour swatch. | <img src="https://github.com/sprioleau/flock/blob/24ca1060216d713bee75dc50b8935ddd665a95d6/.github/pr-evidence/voice-pointing-pills/02-hover-first-pill-card-and-canvas-outline.png?raw=true" width="420"><br>Hovering a pill shows the exact section, its draft and why it was chosen, and outlines it on the canvas. |
| <img src="https://github.com/sprioleau/flock/blob/24ca1060216d713bee75dc50b8935ddd665a95d6/.github/pr-evidence/voice-pointing-pills/05-ordinal-the-third-one.png?raw=true" width="420"><br>"Use the third one" with the pointer on empty canvas resolves to the third draft in view. | <img src="https://github.com/sprioleau/flock/blob/24ca1060216d713bee75dc50b8935ddd665a95d6/.github/pr-evidence/voice-pointing-pills/06b-the-green-one-hover.png?raw=true" width="420"><br>"The green one" matches three things, so the pill turns amber and keeps your words. |
| <img src="https://github.com/sprioleau/flock/blob/24ca1060216d713bee75dc50b8935ddd665a95d6/.github/pr-evidence/voice-pointing-pills/07-which-one-choices-numbered-on-canvas.png?raw=true" width="420"><br>Clicking the amber pill lists the matches. The same numbers appear on the canvas. | <img src="https://github.com/sprioleau/flock/blob/24ca1060216d713bee75dc50b8935ddd665a95d6/.github/pr-evidence/voice-pointing-pills/08-choice-picked.png?raw=true" width="420"><br>After picking, it becomes a normal pill. The button outline hugs the button. |
| <img src="https://github.com/sprioleau/flock/blob/24ca1060216d713bee75dc50b8935ddd665a95d6/.github/pr-evidence/voice-pointing-pills/11-clipped-outline-section-partly-off-canvas.png?raw=true" width="420"><br>Outlines are clipped to the canvas, and the tag moves into the visible part. | <img src="https://github.com/sprioleau/flock/blob/24ca1060216d713bee75dc50b8935ddd665a95d6/.github/pr-evidence/voice-pointing-pills/10-dark-hover-pill.png?raw=true" width="420"><br>Dark mode: pills, hover card and outline. |

## Browser and canvas zoom

Hit-testing and outlines use bounding boxes, so they follow both Chrome's page zoom and the canvas zoom control. Checked at browser zoom 67%, 100%, 125% and 150% and canvas zoom 40%, 100% and 200%. Every pill resolved to the thing under the pointer, and every outline sat within 0px of its target. When zoom leaves fewer drafts in view than "the third one" needs, it guesses from the whole canvas and shows a dashed pill instead of "Not sure".

| Canvas 40% | Canvas 200% | Browser 150% |
|---|---|---|
| <img src="https://github.com/sprioleau/flock/blob/ZOOM_SHA/.github/pr-evidence/voice-pointing-pills/zoom/zoom-canvas-40.png?raw=true" width="280"> | <img src="https://github.com/sprioleau/flock/blob/ZOOM_SHA/.github/pr-evidence/voice-pointing-pills/zoom/zoom-canvas-200.png?raw=true" width="280"> | <img src="https://github.com/sprioleau/flock/blob/ZOOM_SHA/.github/pr-evidence/voice-pointing-pills/zoom/zoom-browser-150-image.png?raw=true" width="280"> |

## How it works

- `lib/voice-references/scan-references.ts` finds reference phrases in the transcript (pure, tested).
- `pointer-trail.ts` samples what the pointer is over every 50 ms while dictating, and picks the dwell winner for each word.
- `canvas-targets.ts` hit-tests by geometry, because sibling drafts are read-only previews with pointer events off. `ReadOnlyEmailPreview` now stamps `data-flock-block-id` and `data-flock-block-type` on its blocks, and frames carry `data-draft-name`.
- `resolve-reference.ts` turns a match plus a canvas snapshot into a target, a guess or a numbered choice (pure, tested).
- `chat-contract.ts` adds an optional `spokenReferences` field. The route passes it to `buildSystemContext`, which appends a `[SPOKEN REFERENCES]` line to the fresh document context. Typed and queued messages send none.

## Testing

- **Unit:** 38 new tests in `src/lib/voice-references` pass. The full web suite has 3,808 passing and 1 failing (`generate-image/generation.test.ts`), which fails the same way on main.
- **Lint and typecheck:** `eslint` and `tsc --noEmit` are clean.
- **Browser:** 4 Playwright runs on `/demo` with three drafts, a fake SpeechRecognition and model keys blanked. Each step was checked: pills, hover cards, ordinals, colour matches with choices, clipping and dark mode. The send was intercepted to confirm the request carries both references with the right document and block ids. The runs found 12 visual and matching issues, and all of them are fixed in this branch. A fifth run checked zoom (above).
- **Not from this branch:** at 40% zoom, the active draft's side toolbar is squashed over the next draft.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01SfQnYiiBrjy7wLBg3brwNH
