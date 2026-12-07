# Phase 2 reviewer brief

You review screenshots of Flock (an email design studio) in light mode. Read-only: never edit app code.

## Inputs

- Shots: docs/audit/2026-12-05/<route>/<state>@<viewport>.png (1440x900, plus 1280x720 and 1024x768 for core states).
- manifest.json in the same folder: per shot it lists axe violations, overlap/offscreen hits and console errors. Use it as evidence.
- Contact sheets: docs/audit/2026-12-05/contact-sheets/<route>.png for a fast scan.
- Source: apps/web/src (read components to name the element and the shared component a fix belongs in).

## Rubric

1. Alignment and spacing: edges line up, consistent gaps, no cramped or orphaned elements.
2. Type: one scale, consistent roles (title, label, body, caption), no stray 9 to 11px text.
3. Color: tokens not one-offs, contrast, consistent accent use.
4. Controls: same control looks the same everywhere (buttons, pills, icon buttons, inputs, menus).
5. Overlays: dialogs, sheets and popovers share one shell, position and close behavior.
6. Feedback: loading, empty, error and success states exist and look alike.
7. Copy: clear and consistent. Flag any Oxford comma ("a, b, and c"). Flag developer copy shown to users.
8. Collisions: things that overlap, clip or sit off screen.

## Severity

- blocks: blocks the job.
- broken: looks broken.
- inconsistent: inconsistent.

## Output

Write JSON to docs/audit/2026-12-05/review/<area>.json: an array of

{ "id": "<area>-NN", "shot": "<relative png path>", "also": ["<other shots>"], "element": "<what, and component file if found>", "rule": "<rubric number and name>", "severity": "blocks|broken|inconsistent", "finding": "<one sentence>", "fix": "<one sentence>", "sharedComponent": "<proposed shared component or null>" }

Aim for 15 to 35 real findings. Merge duplicates. No Oxford commas in your text. Then reply with a short summary: counts by severity and your top 5.
