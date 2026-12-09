/*
  /api/chat configuration constants — the ONE place model ids and pipeline
  flags live.
*/

/*
  Default Gemini model for the chat pipeline. Override with GEMINI_MODEL_ID.

  Chosen for REQUEST HEADROOM, not capability. Measured from the project's
  rate-limit dashboard on 2026-08-04, free tier:

    gemini-3.6-flash       5 RPM ·  20 requests/day   (was hitting 9/5, 33/20)
    gemini-3.5-flash      5 RPM ·  20 requests/day
    gemini-3.5-flash-lite   15 RPM · 500 requests/day

  Twenty requests a day for the WHOLE deployment is not enough to work
  against; five hundred is. That is a 25x difference and it is the entire
  reason for this choice.

  The tradeoff, stated plainly: Lite is the smaller model, and this pipeline
  is tool-heavy (31 tools, a ~47k-char addBlock schema). If tool selection
  degrades, set GEMINI_MODEL_ID=gemini-3.6-flash to go back without a code
  change. Ids are constrained by the installed @ai-sdk/google typed union —
  an invalid one fails at the call, not at boot.
*/
export const DEFAULT_GEMINI_MODEL_ID = "gemini-3.5-flash-lite";

/*
  Default OpenRouter model, used when OPENROUTER_MODEL_ID is unset.

  OpenRouter exists here as the pressure valve for Gemini's ~20-requests/DAY
  free tier (see lib/chat-provider.ts), so the default has to be free too.

  Verified 2026-12-09 against the public catalog at
  https://openrouter.ai/api/v1/models (no key required — re-check with
  `curl -s https://openrouter.ai/api/v1/models`):

  - listed as "NVIDIA: Nemotron 3 Ultra (free)"
  - pricing.prompt "0", pricing.completion "0" — genuinely free tier
  - context_length 1000000
  - supported_parameters includes "tools" — the property that actually
    matters, since this pipeline is tool-driven and a model without
    tool-calling would fail every turn rather than degrade

  Verified against THIS pipeline: on the agent benchmark (6 tasks, both the
  single-pass and skills variants) it completed 11 of 12 tool-calling turns.
  Every prompt here was still tuned against Gemini, which is why Gemini
  remains DEFAULT_CHAT_PROVIDER_ID.

  History: the previous default, "openai/gpt-oss-20b:free", was retired by
  OpenRouter (it now returns 404 "unavailable for free"). Free models come
  and go; when this one does, pick another free model with tool support from
  the catalog.
*/
export const DEFAULT_OPENROUTER_MODEL_ID = "nvidia/nemotron-3-ultra-550b-a55b:free";

/*
  Model id reported in logs when the deterministic mock model is used.
*/
export const MOCK_MODEL_ID = "flock-mock-chat-model";

/*
  Provider selection env vars (all read in ./provider.ts, which is the ONE
  place the choice is made):

  - FLOCK_CHAT_PROVIDER          "gemini" | "openrouter" — the deployment
                                 default. Unset/unknown → "gemini".
  - GOOGLE_GENERATIVE_AI_API_KEY Gemini's key. Unset → Gemini unavailable.
  - OPENROUTER_API_KEY           OpenRouter's key. Unset → unavailable.
  - OPENROUTER_MODEL_ID          Overrides DEFAULT_OPENROUTER_MODEL_ID.

  No key of either kind → every turn runs the deterministic mock, which is
  how CI, the unit suite, and a fresh clone all behave.
*/

/*
  A/B seam (Phase 3.2): the pipeline variant behind the flag.

  - "single-pass"    — one streamText call with the full registry toolset.
    IMPLEMENTED.
  - "triage-execute" — two-step: a cheap triage call picks the relevant block
    types / actions, then an execute call receives only those schemas
    (NOT built yet — `runTriageExecutePipeline` in pipeline.ts throws; drop
    the implementation in there and flip this env var to compare).
  - "skills"         — single-pass with progressive disclosure: a small core
    toolset plus skills that turn more tools on (see skills.ts). IMPLEMENTED.
  - "markup"         — skills, with every block-editing tool replaced by one
    `edit` tool: the model reads the email as markup and writes short edit
    lines (see markup-variant.ts and packages/markup). IMPLEMENTED and the
    DEFAULT.

  Select with the FLOCK_PIPELINE_VARIANT env var. Unset, blank or unknown
  values fall back to "markup"; the other variants stay selectable for
  comparison.
*/
export const PIPELINE_VARIANTS = ["single-pass", "triage-execute", "skills", "markup"] as const;

export type PipelineVariant = (typeof PIPELINE_VARIANTS)[number];

export const DEFAULT_PIPELINE_VARIANT: PipelineVariant = "markup";

export function resolvePipelineVariant(rawValue: string | undefined): PipelineVariant {
  const trimmedValue = rawValue?.trim() ?? "";
  const isKnownVariant = (PIPELINE_VARIANTS as readonly string[]).includes(trimmedValue);
  return isKnownVariant ? (trimmedValue as PipelineVariant) : DEFAULT_PIPELINE_VARIANT;
}

export const PIPELINE_VARIANT: PipelineVariant = resolvePipelineVariant(
  process.env.FLOCK_PIPELINE_VARIANT,
);

/*
  Transport retries per model call, on top of the first attempt. ZERO: one
  attempt, no retries.

  The AI SDK defaults to 2 (three attempts). That default multiplies quota
  spend by 3x exactly when quota is the thing that failed — a 429 retried
  twice is three requests burned to deliver one error. Measured 2026-08-04:
  one turn already costs up to MAX_STEP_COUNT calls plus repairs, so the
  per-minute ceiling arrives long before the daily one.

  The tradeoff, stated plainly: a transient 429 or 503 that would have healed
  on its own now fails the turn, and the user retries by hand. That is the
  intended trade — a visible retry the person chose beats three invisible
  ones that empty the budget.
*/
export const MAX_MODEL_CALL_RETRIES = 0;

/*
  Validation gate (Phase 3.3): at most ONE server-side repair round-trip per
  failed tool call. After that the failure surfaces to the client.
*/
export const MAX_REPAIR_ATTEMPTS_PER_TOOL_CALL = 1;

/*
  Multi-step ceiling for one turn. Content ops have no execute() so the loop
  naturally stops when they are emitted; the headroom lets the model confirm
  editor-action results ("Switched to mobile preview.") in a follow-up step.
*/
export const MAX_STEP_COUNT = 4;
