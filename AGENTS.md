# Session handoffs

Session handoff artifacts are saved in `/Users/temiloluwaprioleau/Desktop/🫴 Handoffs/`. When asked to pick up the work from the previous agent session, look there first. Look for the most recently modified `<subject>-next-agent-prompt_<date>.md`. Read that prompt first, then read any full handoff document it references end to end. Treat the selected next-agent prompt as the delegated prompt for the session unless the user's current request overrides it.

# Verification and delivery

The minimum for every change, before saying it is done or asking the owner to look:

1. Run the relevant tests, the linter and the type checker (`tsc --noEmit`), and make them pass.
2. Run the app and drive every control you touched in a real browser (Playwright, or the preview deploy). Check that each one works, not just that the page loads.
3. Screenshot every state you changed at full size and look at each screenshot closely before showing it. Check alignment (text vertically centered in headers, rows and buttons), edges and padding (nothing clipped, sliders and focus rings fully visible), overflow on short windows, and light and dark themes where they apply. Measure with bounding boxes when unsure. The owner should not be the one finding visual bugs.
4. For any Convex schema change, run `convex deploy` successfully before committing and pushing; that deploy triggers the Vercel deployment.

As soon as a feature set passes these checks, commit and push it so continuous deployment can begin before starting the next feature set.

While working, share progress as screenshots, not only text. When the owner is unsure what they want and asks for options, build working prototypes they can open and click through (for example an artifact or a local route), not static descriptions.

# Pull request evidence

Every pull request records what changed so the history reads on its own later:

- Show the testing evidence: which suites ran, their pass counts and any browser checks.
- For any UI change, include screenshots and a recorded demo of the interactions, each with a caption that says what it shows, what the feature does and how it changed. Show before and after where something changed.
- Upload the images and recordings to GitHub as part of the PR (committed under `.github/pr-evidence/<branch>/`, since `docs/` is git-ignored, or attached to the PR description) so they stay with the PR.
- If evidence has to live outside the PR branch, add it to the existing `pr-assets` branch (one folder per PR) and link it with `https://github.com/sprioleau/flock/blob/pr-assets/<folder>/<file>?raw=true`. Never create a new branch just for screenshots or demos. Vercel deploys every branch, and a branch with no app code fails its preview build. `pr-assets` and `pr-evidence` carry a `vercel.json` with `"git": { "deploymentEnabled": false }` so pushes to them never deploy: keep that file in place, and copy it (at the repo root and at `apps/web/`) into any other evidence-only branch before its first push.

## Writing the PR description so evidence renders

A description whose images show as text is a failed PR description. Every Flock PR description must show its screenshots inline and play its demo video.

- **Images:** commit them under `.github/pr-evidence/<branch>/` and embed with a pinned commit SHA: `<img src="https://github.com/sprioleau/flock/blob/<sha>/.github/pr-evidence/<branch>/<file>.png?raw=true" width="360">` (or `![caption](same URL)`). Put before and after side by side in a table, with a caption saying what each shows.
- **Demo video:** GitHub plays a video inline only when it is an upload at `https://github.com/user-attachments/assets/...`. Drag or paste the `.mp4` into the PR description editor in a signed-in browser, wait for the upload link and keep it on its own line. A link to the `.mp4` in the repo does not play: keep it only as a "full quality" fallback, with a `.gif` of the same demo as an inline preview.
- **Write the body from a path that keeps HTML intact:** `gh pr edit <n> --body-file <file>` on the owner's machine, or the GitHub web editor. Cloud Claude sessions' GitHub API writes have escaped `<img>` into `&lt;img`, dropped the `!` from Markdown images and wrapped URLs in backticks, which leaves every image as text. Do not write a description with images through that path.
- **Verify before reporting the PR:** read the rendered body (`gh api repos/sprioleau/flock/pulls/<n> -H "Accept: application/vnd.github.html+json" --jq .body_html`) and confirm it has one `<img` per screenshot and a `<video` for the demo, then look at the PR page itself. If anything shows as text, fix it before telling the owner the PR is ready.

# Project memory

Project documentation is currently git-ignored and stored in `/Users/temiloluwaprioleau/dev/flock/docs`. Use that directory for decisions, feature ideas, and other project knowledge that should persist beyond a session, except for next-agent handoffs, which stay in the desktop handoff directory documented above. When the owner asks what to build next, inspect the project docs and resurface relevant unbuilt ideas captured by previous session agents.

The consolidated running ledger is `/Users/temiloluwaprioleau/dev/flock/docs/feature-backlog.md`. For every “what's next?”, “pending work”, or similar planning request, read the ledger and the detailed source proposal(s), resurface the relevant unbuilt ideas, and update the ledger when a feature's status changes. Keep the ledger's statuses evidence-based and preserve source documents as the detailed record.

# Communication

Respond to the owner in a straight-to-the-point manner. Include enough context to support decisions about direction, but omit highly detailed explanations unless the owner explicitly asks for them.

# Orchestration

Keep the main agent's context lean by acting as an orchestrator. For each substantial task, dispatch bounded exploration or implementation slices to parallel subagents whenever possible, using the Luna model for subagents when supported. Give every subagent an explicit file fence, required verification and failing-first/negative tests, and a no-git-mutation rule. Reconcile and personally review the results in the main agent before integrating, committing, or pushing.

# Convex usage: keep tests and agents off the cloud dev deployment

Flock runs on the Convex free plan, and the cloud dev deployment's database I/O and egress count against the same monthly limit as production. Do not point automated work at it:

- `npx playwright test` starts its own local Convex backend (`e2e/support/local-convex.mjs`) and points the e2e Next server at it. Keep it that way.
- An agent working in a worktree that needs a running backend starts the same local one instead of using the copied `.env.local`:

  ```bash
  node e2e/support/local-convex.mjs
  ```

  Then run Next with `NEXT_PUBLIC_CONVEX_URL=http://127.0.0.1:3290 NEXT_PUBLIC_CONVEX_SITE_URL=http://127.0.0.1:3291`. Set `FLOCK_LOCAL_CONVEX_PORT` to run a second one beside it. It never rewrites the repo's `.env.local`.
- Keep large payloads (imported HTML, generated sources) out of rows that lists read. Convex reads whole documents, so one big field on `documents` is paid for by every list of drafts and resent by every live query.

# MCP server versioning

Flock's MCP server lives in `apps/web/src/lib/mcp/` (endpoint `apps/web/src/app/api/mcp/route.ts`). Connected agents rely on its tool names and inputs, so every change to it is versioned:

1. Bump `MCP_SERVER_VERSION` in `apps/web/src/lib/mcp/config.ts` by semantic versioning against the tool surface:
   - **Major:** a tool is removed or renamed, or a change breaks an existing call (a new required input, a removed or retyped input).
   - **Minor:** a new tool or a new optional input.
   - **Patch:** descriptions, messages, progress steps, fixes and speed.
2. Add an entry at the top of `apps/web/src/lib/mcp/CHANGELOG.md`.
3. Regenerate the tool manifest, then run the route tests normally to confirm it matches:

   ```bash
   cd apps/web && UPDATE_MCP_MANIFEST=1 pnpm vitest run src/app/api/mcp/route.test.ts
   ```

`src/app/api/mcp/route.test.ts` fails whenever the version or any tool's input schema stops matching `mcp-tool-manifest.json`, so an unversioned change cannot pass CI. Prefer additive changes (new optional inputs, new tools) over breaking ones. `FLOCK_MCP_ENABLED=false` on Vercel is the production kill switch.
