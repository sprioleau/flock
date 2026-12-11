# Session handoffs

Session handoff artifacts are saved in `/Users/temiloluwaprioleau/Desktop/🫴 Handoffs/`. When asked to pick up the work from the previous agent session, look there first. Look for the most recently modified `<subject>-next-agent-prompt_<date>.md`. Read that prompt first, then read any full handoff document it references end to end. Treat the selected next-agent prompt as the delegated prompt for the session unless the user's current request overrides it.

# Verification and delivery

Always run the relevant test suites and confirm the linter passes. For substantial features, open the app in a browser, exercise the complete user-facing flow, and verify it behaves according to the owner's requirements. For any Convex schema change, run `convex deploy` successfully before committing and pushing; that deploy triggers the Vercel deployment. As soon as a feature set passes its automated and browser verification, commit and push it so continuous deployment can begin before starting the next feature set.

# Pull request evidence

Every pull request records what changed so the history reads on its own later:

- Show the testing evidence: which suites ran, their pass counts and any browser checks.
- For any UI change, include screenshots (and recordings for interactions), each with a caption that says what it shows, what the feature does and how it changed. Show before and after where something changed.
- Upload the images and recordings to GitHub as part of the PR (committed under `.github/pr-evidence/<branch>/`, since `docs/` is git-ignored, or attached to the PR description) so they stay with the PR.
- If evidence has to live outside the PR branch, add it to the existing `pr-assets` branch (one folder per PR) and link it with `https://github.com/sprioleau/flock/blob/pr-assets/<folder>/<file>?raw=true`. Never create a new branch just for screenshots or demos. Vercel deploys every branch, and a branch with no app code fails its preview build. `pr-assets` and `pr-evidence` carry a `vercel.json` with `"git": { "deploymentEnabled": false }` so pushes to them never deploy: keep that file in place, and copy it (at the repo root and at `apps/web/`) into any other evidence-only branch before its first push.

# Project memory

Project documentation is currently git-ignored and stored in `/Users/temiloluwaprioleau/dev/flock/docs`. Use that directory for decisions, feature ideas, and other project knowledge that should persist beyond a session, except for next-agent handoffs, which stay in the desktop handoff directory documented above. When the owner asks what to build next, inspect the project docs and resurface relevant unbuilt ideas captured by previous session agents.

The consolidated running ledger is `/Users/temiloluwaprioleau/dev/flock/docs/feature-backlog.md`. For every “what's next?”, “pending work”, or similar planning request, read the ledger and the detailed source proposal(s), resurface the relevant unbuilt ideas, and update the ledger when a feature's status changes. Keep the ledger's statuses evidence-based and preserve source documents as the detailed record.

Unbuilt design and product ideas live in `docs/design-ideas.md`, the one file in `docs/` that is committed, so cloud sessions and sessions on the Mac write to the same list. When a session parks an idea for later, add it there (grouped by area, with who raised it and its status). When an idea ships, move it to its Shipped section with the PR number.

# Communication

Respond to the owner in a straight-to-the-point manner. Include enough context to support decisions about direction, but omit highly detailed explanations unless the owner explicitly asks for them.

# Orchestration

Keep the main agent's context lean by acting as an orchestrator. For each substantial task, dispatch bounded exploration or implementation slices to parallel subagents whenever possible, using the Luna model for subagents when supported. Give every subagent an explicit file fence, required verification and failing-first/negative tests, and a no-git-mutation rule. Reconcile and personally review the results in the main agent before integrating, committing, or pushing.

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
