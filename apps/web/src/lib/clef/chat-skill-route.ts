import type { ModelMessage, UIMessage } from "ai";
import { MARKUP_SKILLS } from "@/app/api/chat/markup-variant";
import { createTtlCache } from "@/app/api/chat/ttl-cache";
import { logRecord, summarizeError } from "@/lib/observability/log";
import { getPostHogServer } from "@/lib/observability/posthog-server";
import { readClefConfig, type ClefConfig, type ClefModel } from "./clef-client";
import { routeSkillsWithClef, type ClefSkillRoute } from "./skill-routing";

/*
  Clef skill routing for the chat turn (markup pipeline).

  Offline eval (Dec 11 2026, 40 labelled requests, src/lib/clef/eval):
  regex 18/40 exact with 8 turns needing an extra loadSkill step; full Clef
  34/40 exact with none, p50 301 ms. Clef-flash was less accurate and slower
  at p95, and regex+Clef loaded more unneeded skills than Clef alone, so Clef
  REPLACES the regex here and the regex is only the fallback.

  The call starts the moment the request arrives and runs while the turn
  resolves brand, saved sections, the caller and the history, so most of its
  time is hidden behind work the turn did anyway. It gets a fixed budget from
  request start; past it (or on any error) the turn uses the regex, exactly as
  before. loadSkill stays on either way, so a wrong route costs a step and
  never a broken turn.
*/

export const CLEF_ROUTING_MODEL: ClefModel = "clef";

/*
  From request start. The Promise.all setup batch it overlaps usually takes a
  few hundred ms on its own; this leaves room for Clef's p95 (542 ms from a
  home connection, less from Vercel) without ever holding a turn long.
*/
export const CLEF_ROUTING_BUDGET_MS = 800;

const PREVIOUS_ASSISTANT_MAX_CHARS = 600;
const REQUEST_MAX_CHARS = 4_000;

const skillNameByToolName = new Map(
  MARKUP_SKILLS.flatMap((skill) => skill.toolNames.map((toolName) => [toolName, skill.name] as const)),
);

function textOf(message: Pick<UIMessage, "parts">): string {
  return message.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join(" ")
    .trim();
}

/*
  The person's latest request and, when there is one, the assistant reply it
  answers ("yes, do that" only makes sense next to the question).
  Continuation requests (after a client-applied tool) end in an assistant
  message; they route on the same user message, so the route stays stable
  across every request of one turn.
*/
export function readRoutingInput(
  messages: readonly Pick<UIMessage, "role" | "parts">[],
): { request: string; previousAssistantText?: string } | null {
  let userIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]!.role === "user") {
      userIndex = index;
      break;
    }
  }
  if (userIndex === -1) return null;
  const request = textOf(messages[userIndex]!).slice(0, REQUEST_MAX_CHARS);
  if (request.length === 0) return null;
  for (let index = userIndex - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.role === "user") break;
    if (message.role !== "assistant") continue;
    const text = textOf(message);
    if (text.length > 0) {
      return { request, previousAssistantText: text.slice(-PREVIOUS_ASSISTANT_MAX_CHARS) };
    }
  }
  return { request };
}

/*
  Skills whose tools this turn already called (since the latest user message).
  Keeps them on for the turn's continuation requests whatever the router says.
*/
export function getSkillsUsedSinceLastUserMessage(messages: readonly ModelMessage[]): string[] {
  const used = new Set<string>();
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.role === "user") break;
    if (message.role !== "assistant" || typeof message.content === "string") continue;
    for (const part of message.content) {
      if (part.type !== "tool-call") continue;
      const skillName = skillNameByToolName.get(part.toolName);
      if (skillName !== undefined) used.add(skillName);
    }
  }
  return [...used];
}

export interface PendingClefRoute {
  promise: Promise<ClefSkillRoute>;
  startedAtMs: number;
  /*
    Set when an earlier request of the same user turn already routed this
    exact input: the turn reuses those skills and no call is made.
  */
  cachedSkillNames?: string[];
}

/*
  One user turn is several POSTs (the client auto-continues after each batch of
  tool results, up to 4 times) and every one of them used to re-run the router
  on the SAME latest user message. The route is a pure function of the routing
  input (latest request plus the assistant text it answers), which every
  continuation resends unchanged, so it is memoized on that input: a Workers AI
  call and up to ~800 ms of waiting saved per continuation. Only successful
  Clef routes are kept (a timeout or error falls back to the regex and the next
  request may try Clef again). In-memory and short-lived: a miss, from another
  server instance or an expired entry, just routes again. Skills a turn's tools
  already used are re-added by the caller on every request, so a reused route
  never drops a tool mid-turn.
*/
export const CLEF_ROUTE_CACHE_TTL_MS = 10 * 60 * 1000;
const clefRouteCache = createTtlCache<string[]>({ ttlMs: CLEF_ROUTE_CACHE_TTL_MS, maxEntries: 500 });

export function clearClefRouteCache(): void {
  clefRouteCache.clear();
}

function buildRouteCacheKey(input: { request: string; previousAssistantText?: string }): string {
  return JSON.stringify([CLEF_ROUTING_MODEL, input.request, input.previousAssistantText ?? null]);
}

/*
  Starts the call, or returns null when Clef is not configured, the run is a
  mock or there is no typed request to route.
*/
export function startClefSkillRoute({
  messages,
  isMockRun,
  env = process.env,
  now = () => performance.now(),
  route = routeSkillsWithClef,
}: {
  messages: readonly Pick<UIMessage, "role" | "parts">[];
  isMockRun: boolean;
  env?: Record<string, string | undefined>;
  now?: () => number;
  route?: typeof routeSkillsWithClef;
}): PendingClefRoute | null {
  if (isMockRun) return null;
  const config: ClefConfig | null = readClefConfig(env);
  if (config === null) return null;
  const input = readRoutingInput(messages);
  if (input === null) return null;
  const startedAtMs = now();
  const cacheKey = buildRouteCacheKey(input);
  const cachedSkillNames = clefRouteCache.get(cacheKey);
  if (cachedSkillNames !== undefined) {
    return { promise: new Promise<ClefSkillRoute>(() => undefined), startedAtMs, cachedSkillNames };
  }
  const promise = route({
    config,
    model: CLEF_ROUTING_MODEL,
    request: input.request,
    ...(input.previousAssistantText === undefined ? {} : { previousAssistantText: input.previousAssistantText }),
    abortSignal: AbortSignal.timeout(CLEF_ROUTING_BUDGET_MS * 4),
  });
  /*
    A late rejection after the turn moved on must not surface as unhandled.
  */
  promise.then(
    (clefRoute) => clefRouteCache.set(cacheKey, clefRoute.skillNames),
    () => undefined,
  );
  return { promise, startedAtMs };
}

export type SkillRouteSource = "clef" | "cache" | "regex" | "regex-timeout" | "regex-error";

export interface ResolvedSkillRoute {
  skillNames: string[];
  source: SkillRouteSource;
  /*
    How long the turn actually waited on Clef after its own setup finished.
  */
  waitedMs: number;
}

export async function resolveSkillRoute({
  pending,
  regexSkillNames,
  budgetMs = CLEF_ROUTING_BUDGET_MS,
  now = () => performance.now(),
  telemetry,
}: {
  pending: PendingClefRoute | null;
  regexSkillNames: string[];
  budgetMs?: number;
  now?: () => number;
  telemetry: { traceId: string; distinctId: string | null; conversationId: string | null };
}): Promise<ResolvedSkillRoute> {
  if (pending === null) return { skillNames: regexSkillNames, source: "regex", waitedMs: 0 };
  if (pending.cachedSkillNames !== undefined) {
    const resolved: ResolvedSkillRoute = { skillNames: pending.cachedSkillNames, source: "cache", waitedMs: 0 };
    logRecord({
      tag: "flock.chat.skillRoute",
      flock_operation: "chat.skillRoute",
      flock_trace_id: telemetry.traceId,
      source: resolved.source,
      skills: resolved.skillNames,
    });
    return resolved;
  }
  const waitStartedAtMs = now();
  const remainingMs = Math.max(0, pending.startedAtMs + budgetMs - waitStartedAtMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), remainingMs);
  });
  let resolved: ResolvedSkillRoute;
  let route: ClefSkillRoute | null = null;
  try {
    const outcome = await Promise.race([pending.promise, timeout]);
    if (outcome === "timeout") {
      resolved = { skillNames: regexSkillNames, source: "regex-timeout", waitedMs: now() - waitStartedAtMs };
    } else {
      route = outcome;
      resolved = { skillNames: outcome.skillNames, source: "clef", waitedMs: now() - waitStartedAtMs };
    }
  } catch (error) {
    resolved = { skillNames: regexSkillNames, source: "regex-error", waitedMs: now() - waitStartedAtMs };
    logRecord({ tag: "flock.chat.skillRoute.failed", traceId: telemetry.traceId, error: summarizeError(error) }, "error");
  } finally {
    clearTimeout(timer);
  }
  recordSkillRoute({ resolved, route, regexSkillNames, telemetry });
  return resolved;
}

function recordSkillRoute({
  resolved,
  route,
  regexSkillNames,
  telemetry,
}: {
  resolved: ResolvedSkillRoute;
  route: ClefSkillRoute | null;
  regexSkillNames: string[];
  telemetry: { traceId: string; distinctId: string | null; conversationId: string | null };
}): void {
  const properties = {
    flock_operation: "chat.skillRoute",
    flock_trace_id: telemetry.traceId,
    source: resolved.source,
    skills: resolved.skillNames,
    regex_skills: regexSkillNames,
    clef_skills: route?.skillNames ?? null,
    clef_probabilities: route?.probabilities ?? null,
    clef_latency_ms: route === null ? null : Math.round(route.latencyMs),
    waited_ms: Math.round(resolved.waitedMs),
  };
  logRecord({ tag: "flock.chat.skillRoute", ...properties });
  if (route === null) return;
  /*
    As an $ai_generation so it sits beside the turn's Gemini calls in PostHog
    LLM analytics (latency, tokens, cost by flock_operation).
  */
  const posthog = getPostHogServer();
  if (posthog === null) return;
  try {
    posthog.capture({
      distinctId: telemetry.distinctId ?? telemetry.traceId,
      event: "$ai_generation",
      properties: {
        ...properties,
        $ai_provider: "cloudflare",
        $ai_model: `@cf/cloudflare/${CLEF_ROUTING_MODEL}`,
        $ai_latency: route.latencyMs / 1000,
        $ai_input_tokens: route.inputTokens ?? undefined,
        $ai_output_tokens: 0,
        $ai_trace_id: telemetry.traceId,
        ...(telemetry.conversationId === null ? {} : { $ai_session_id: telemetry.conversationId }),
        ...(telemetry.distinctId === null ? { $process_person_profile: false } : {}),
      },
    });
  } catch {
    /*
      Analytics never fails a turn.
    */
  }
}
