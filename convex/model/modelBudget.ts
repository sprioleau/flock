/*
  The shared model budget: ONE token bucket in front of every model call.

  WHY. Chat turns, chat repair rounds, the page classifier and the agent
  (persona) runner all spend the same Gemini free-tier quota: 15 requests a
  minute and 500 a day for the whole deployment. Before this bucket each
  caller metered itself (or nothing), agent calls retried a 429 three times,
  and an editing session with a few agents switched on could drain the day's
  500 in three to four hours, after which chat stopped working for everyone.

  THE RULES, in priority order:
  1. Chat comes first. A chat call may spend the bucket down to zero.
  2. Agents only spend from ABOVE a reserve. When the minute bucket or the
     day bucket is at or below its chat reserve, an agent run is skipped, not
     queued and not retried. The reserve is what keeps a busy agent from
     taking the last few calls a person typing into chat is about to need.
  3. Agents run at most once a minute per email. The per-email stamp is
     taken when the call is granted (a granted call spends quota whether it
     later succeeds or fails). A manual "Check now" or "Try again" from a
     person is exempt from this one rule (it costs them a credit already),
     but never from rule 2.
  4. Nobody retries a rate-limit response. A 429 means the bucket was wrong
     about the provider; retrying it only spends more of what ran out.

  Refill is continuous (tokens accrue per millisecond), so the minute bucket
  behaves like a smooth 15-per-minute rate rather than a cliff at :00.

  Pure functions only: the Convex mutation (convex/modelBudget.ts) loads the
  row, calls decideModelCall and writes the returned state. Unit tests live
  in apps/web/src/lib/model-budget.test.ts.
*/

export type ModelCallPriority = "chat" | "agent";

export interface ModelBudgetConfig {
  minuteCapacity: number;
  dayCapacity: number;
  /*
    Tokens agents may never take: they belong to chat.
  */
  chatMinuteReserve: number;
  chatDayReserve: number;
  /*
    Minimum gap between two agent runs on the same email.
  */
  agentMinIntervalPerEmailMs: number;
}

export const MINUTE_MS = 60_000;
export const DAY_MS = 86_400_000;

export const MODEL_BUDGET_CONFIG: ModelBudgetConfig = {
  minuteCapacity: 15,
  dayCapacity: 500,
  chatMinuteReserve: 5,
  chatDayReserve: 150,
  agentMinIntervalPerEmailMs: MINUTE_MS,
};

export interface BucketState {
  minuteTokens: number;
  dayTokens: number;
  refilledAtMs: number;
}

export type ModelBudgetDenialReason =
  | "minute-limit"
  | "daily-limit"
  | "budget-low"
  | "email-minute-limit";

export type ModelBudgetDecision =
  | { isAllowed: true }
  | { isAllowed: false; reason: ModelBudgetDenialReason; retryAfterMs: number };

export function createFullBucket({
  nowMs,
  config = MODEL_BUDGET_CONFIG,
}: {
  nowMs: number;
  config?: ModelBudgetConfig;
}): BucketState {
  return { minuteTokens: config.minuteCapacity, dayTokens: config.dayCapacity, refilledAtMs: nowMs };
}

/*
  Accrue tokens for the time since the last refill, capped at capacity. A
  clock that moved backwards accrues nothing rather than draining tokens.
*/
export function refillBucket({
  state,
  nowMs,
  config = MODEL_BUDGET_CONFIG,
}: {
  state: BucketState;
  nowMs: number;
  config?: ModelBudgetConfig;
}): BucketState {
  const elapsedMs = Math.max(0, nowMs - state.refilledAtMs);
  return {
    minuteTokens: Math.min(
      config.minuteCapacity,
      state.minuteTokens + (elapsedMs * config.minuteCapacity) / MINUTE_MS,
    ),
    dayTokens: Math.min(config.dayCapacity, state.dayTokens + (elapsedMs * config.dayCapacity) / DAY_MS),
    refilledAtMs: Math.max(nowMs, state.refilledAtMs),
  };
}

/*
  How long until `tokens` grows to `target` at `capacity` per `windowMs`.
*/
function msUntil({
  tokens,
  target,
  capacity,
  windowMs,
}: {
  tokens: number;
  target: number;
  capacity: number;
  windowMs: number;
}): number {
  if (tokens >= target) {
    return 0;
  }
  return Math.ceil(((target - tokens) * windowMs) / capacity);
}

/*
  One call's verdict plus the bucket state to persist. The state is the
  refilled state on a denial (so refill progress is kept) and the refilled
  state minus one token in each bucket on a grant.
*/
export function decideModelCall({
  state,
  nowMs,
  priority,
  lastAgentRunAtMs = null,
  isManual = false,
  config = MODEL_BUDGET_CONFIG,
}: {
  state: BucketState | null;
  nowMs: number;
  priority: ModelCallPriority;
  /*
    Agent priority only: when this email's last granted agent run was.
  */
  lastAgentRunAtMs?: number | null;
  /*
    A person clicked (Check now, Try again): skips the per-email minute rule.
  */
  isManual?: boolean;
  config?: ModelBudgetConfig;
}): { decision: ModelBudgetDecision; nextState: BucketState } {
  const refilled = refillBucket({ state: state ?? createFullBucket({ nowMs, config }), nowMs, config });

  if (priority === "agent" && !isManual && lastAgentRunAtMs !== null) {
    const sinceLastRunMs = nowMs - lastAgentRunAtMs;
    if (sinceLastRunMs < config.agentMinIntervalPerEmailMs) {
      return {
        decision: {
          isAllowed: false,
          reason: "email-minute-limit",
          retryAfterMs: config.agentMinIntervalPerEmailMs - sinceLastRunMs,
        },
        nextState: refilled,
      };
    }
  }

  /*
    Agents need one token ABOVE the reserve; chat only needs one token.
  */
  const minuteFloor = priority === "agent" ? config.chatMinuteReserve : 0;
  const dayFloor = priority === "agent" ? config.chatDayReserve : 0;
  const hasMinuteToken = refilled.minuteTokens >= minuteFloor + 1;
  const hasDayToken = refilled.dayTokens >= dayFloor + 1;

  if (!hasDayToken) {
    return {
      decision: {
        isAllowed: false,
        reason: priority === "agent" ? "budget-low" : "daily-limit",
        retryAfterMs: msUntil({
          tokens: refilled.dayTokens,
          target: dayFloor + 1,
          capacity: config.dayCapacity,
          windowMs: DAY_MS,
        }),
      },
      nextState: refilled,
    };
  }
  if (!hasMinuteToken) {
    return {
      decision: {
        isAllowed: false,
        reason: priority === "agent" ? "budget-low" : "minute-limit",
        retryAfterMs: msUntil({
          tokens: refilled.minuteTokens,
          target: minuteFloor + 1,
          capacity: config.minuteCapacity,
          windowMs: MINUTE_MS,
        }),
      },
      nextState: refilled,
    };
  }

  return {
    decision: { isAllowed: true },
    nextState: {
      minuteTokens: refilled.minuteTokens - 1,
      dayTokens: refilled.dayTokens - 1,
      refilledAtMs: refilled.refilledAtMs,
    },
  };
}
