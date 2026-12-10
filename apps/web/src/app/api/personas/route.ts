import { ConvexHttpClient } from "convex/browser";
import { z } from "zod";
import { chargeCreditForRequest } from "@/lib/auth/credits";
import { MOCK_MODEL_HEADER, MODEL_RESPONSE_HEADER } from "@/lib/chat-contract";
import { hashIdentifier } from "@/lib/observability/log";
import { getSessionIdFromCookieHeader } from "@/lib/session-cookie";
import { runPersonaReview } from "./run-review";

/*
  POST /api/personas — the multi-agent canvas v0 ADVISORY RUNNER
  (docs/proposals/multi-agent-canvas.md §3.3 model A, §4.2 batched call).

  One settled user gesture (client watcher, use-persona-advisors.ts) fires at
  most ONE Gemini analysis call covering ALL enabled advisory personas. The
  prompt stacks cache-friendly (§3.4): shared static core first, then the
  enabled personas' markdowns ordered by slug (a stable extended prefix per
  enabled set), fresh tokens (outline + trigger summary) always last.

  Structured output = per-persona findings. A finding MAY carry concrete
  intent-level edits — property edits ({blockId, property, value}) and/or
  copy rewrites ({blockId, text} as PLAIN TEXT) — which finding-ops.ts
  translates deterministically into `updateBlockProperties` / `updateText`
  operations (the llm-tool-interface principle: simple args in, structure
  built server-side). Every op batch is DRY-RUN through the SDK's pure
  `applyOperations` before it is surfaced; findings whose ops fail the dry-run
  degrade to informational. Personas never dispatch anything — findings become
  source:"analysis" suggestions client-side, and only a human clicking Apply
  writes to the document.

  Budget discipline (§5.1): per-persona cooldowns gate client-side; this
  route adds a per-document minimum interval and an outline-unchanged skip
  as server backstops, plus a `flock.personas.request` JSON log line so
  tokens-per-run stay observable. Above all of those sits the SHARED MODEL
  BUDGET (lib/model-budget.ts, convex/modelBudget.ts): a real run reserves
  one token at agent priority before calling, and is skipped when the
  bucket is down to the reserve kept for chat, or when this email already
  ran an agent call in the last minute. One attempt, never retried: the SDK
  would otherwise retry a 429 twice, three calls for one run.

  FAILURES ARE VISIBLE (personaRunFailures). A failed run records a plain
  reason per agent so every tab can show "Couldn't finish this check" with
  Try again; a later successful run for those agents clears it. Requests carrying `x-flock-mock: 1` (or any
  request when GOOGLE_GENERATIVE_AI_API_KEY is absent — the chat route's exact
  convention) skip the Gemini call for a deterministic mock findings set;
  everything else in the pipeline stays real.

  FORCED MOCK ON DEMO DOCUMENTS (demo-mode.md §H, stage 2). A document whose
  row carries `isDemo` runs the mock NO MATTER WHAT THE CLIENT SENT — resolved
  from the row this route already fetches, so it costs no extra read. /demo is
  a public unauthenticated link onto a Gemini free-tier quota shared with
  production; a header the client chooses to send is a request, not a guard.
  The rule itself lives in lib/demo/mock-authority.ts.

  PERSISTENCE (multi-agent v1): surviving findings are RECORDED in the
  `personaFindings` table (convex/personaFindings.ts) rather than consumed
  only by the initiating client — every tab/collaborator reads them
  reactively, and dismiss/apply converge through row status. Each finding is
  stored with `targetSnapshots` (stableStringify of every block it depends
  on, from THIS run's doc snapshot — the exact doc the ops were dry-run
  against) as the shared staleness baseline. Before the call, the runner
  prunes stale open rows and feeds the fresh ones back into the prompt as
  §5.6b turn-input dedup context — per-request data, appended in the
  fresh-tokens-LAST position (the user message), never into a static layer.
*/

/*
  The run itself lives in run-review.ts (runPersonaReview), shared with the
  MCP review_email tool. This route adds only what is particular to a
  person at the editor: the request body, the cookie-based credit charge
  (with its owner override) and the HTTP responses.
*/

const requestBodySchema = z.object({
  documentId: z.string().min(1),
  personaSlugs: z.array(z.string().min(1)).min(1).max(8),
  /*
    Short human-readable note about the settled gesture(s) that triggered this run.
  */
  triggerSummary: z.string().max(600).optional(),
  /*
    An explicit human "Check now" (persona-sweep.ts) rather than the ambient
    settled-edit watcher. Explicit intent is the strongest trigger there is:
    it bypasses the server cooldown AND the outline-unchanged skip (the user
    wants a fresh verdict on the document AS IS). The in-flight guard still
    applies — one batched analysis call per document at a time.
  */
  isManualSweep: z.boolean().optional(),
});

function failureResponse({ message, status }: { message: string; status: number }): Response {
  return Response.json({ isOk: false, message }, { status });
}

function skippedResponse(skippedReason: string): Response {
  return Response.json({ isOk: true, findings: [], skippedReason });
}

export async function POST(request: Request) {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return failureResponse({ status: 400, message: "Request body must be JSON." });
  }
  const parsedBody = requestBodySchema.safeParse(json);
  if (!parsedBody.success) {
    return failureResponse({ status: 400, message: "Expected { documentId, personaSlugs }." });
  }
  const { documentId, personaSlugs, triggerSummary } = parsedBody.data;

  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (convexUrl === undefined) {
    return failureResponse({ status: 500, message: "Convex is not configured." });
  }

  const result = await runPersonaReview({
    documentKey: documentId,
    personaSlugs,
    triggerSummary,
    isManualSweep: parsedBody.data.isManualSweep === true,
    isMockRequestedByClient: request.headers.get(MOCK_MODEL_HEADER) === "1",
    isSkippedWhenNothingToReview: true,
    services: {
      convex: new ConvexHttpClient(convexUrl),
      chargeCredit: ({ isMockRun }) => chargeCreditForRequest({ request, isMockRun }),
      sessionHash: hashIdentifier(getSessionIdFromCookieHeader(request.headers.get("cookie"))),
    },
  });
  if (result.kind === "skipped") {
    return skippedResponse(result.reason);
  }
  if (result.kind === "failed") {
    return failureResponse({ status: result.status, message: result.message });
  }
  /*
    The same model verdict the run's log line carries, on the wire — see
    MODEL_RESPONSE_HEADER. Only the success response names a model, because
    it is the only one that ran (or deliberately did not run) one.
  */
  return Response.json(
    { isOk: true, findings: result.findings, usage: result.usage },
    { headers: { [MODEL_RESPONSE_HEADER]: result.modelId } },
  );
}
