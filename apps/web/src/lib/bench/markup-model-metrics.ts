import type { ModelMessage } from "ai";
import { getMarkupActiveToolNames, routeMarkupSkills } from "@/app/api/chat/markup-variant";
import type { ModelConversation } from "./markup-model-turns";

/*
  Caching and call-count measures for the real-model bench
  (run-markup-model.script.ts), kept pure so they are tested.

  Gemini's implicit cache compares the tool declarations first, then the
  system text, then the messages. Any change in the declared tool set serves
  nothing from cache, so the bench counts those changes next to the cached
  share the provider reports (usageMetadata.cachedContentTokenCount, which
  the AI SDK exposes as inputTokens.cacheRead).
*/

export interface CallUsage {
  inputTokens: number;
  cachedTokens: number;
}

export interface CachingSummary {
  /*
    Cached input tokens over all input tokens, weighted by tokens.
  */
  cachedShare: number;
  meanCachedTokensPerCall: number;
  meanUncachedTokensPerCall: number;
  /*
    Calls that were served any tokens from cache.
  */
  callsWithCacheHitShare: number;
}

export function summarizeCaching(calls: readonly CallUsage[]): CachingSummary {
  if (calls.length === 0) {
    return { cachedShare: 0, meanCachedTokensPerCall: 0, meanUncachedTokensPerCall: 0, callsWithCacheHitShare: 0 };
  }
  const input = calls.reduce((sum, call) => sum + call.inputTokens, 0);
  const cached = calls.reduce((sum, call) => sum + call.cachedTokens, 0);
  return {
    cachedShare: input === 0 ? 0 : cached / input,
    meanCachedTokensPerCall: cached / calls.length,
    meanUncachedTokensPerCall: (input - cached) / calls.length,
    callsWithCacheHitShare: calls.filter((call) => call.cachedTokens > 0).length / calls.length,
  };
}

export interface RequestToolSet {
  conversation: string;
  /*
    The declared tool names in the order sent, joined.
  */
  toolSetKey: string;
}

/*
  Requests whose declared tools differ from the request before them in the
  same conversation. The first request of a conversation does not count.
*/
export function countToolSetChanges(requests: readonly RequestToolSet[]): number {
  let changes = 0;
  requests.forEach((request, index) => {
    const previous = index === 0 ? null : requests[index - 1]!;
    if (previous !== null && previous.conversation === request.conversation && previous.toolSetKey !== request.toolSetKey) {
      changes += 1;
    }
  });
  return changes;
}

/*
  The offline counterpart: the first request of every scripted turn, routed
  by the regex as the pipeline's fallback routes it, with only the user
  messages as history (what the model would call is unknown offline). Counts
  the turns whose declared tool set differs from the turn before.
*/
export function countScriptedToolSetChanges(conversations: readonly ModelConversation[]): number {
  const requests: RequestToolSet[] = conversations.flatMap((conversation) => {
    let history: ModelMessage[] = [...conversation.seedHistory];
    return conversation.turns.map((turn) => {
      history = [...history, { role: "user", content: turn.user }];
      return { conversation: conversation.name, toolSetKey: getMarkupActiveToolNames(routeMarkupSkills(history)).join(",") };
    });
  });
  return countToolSetChanges(requests);
}

/*
  ---------------------------------------------------------------------------
  Ratchet
  ---------------------------------------------------------------------------
*/

export interface MarkupModelMeasures {
  cachedShare: number;
  callsPerEdit: number;
  editSuccessRate: number;
}

export interface MarkupModelBudgets {
  minCachedShare: number;
  maxCallsPerEdit: number;
  minEditSuccessRate: number;
}

/*
  A real model is noisy: two runs of the same 26 turns differed by one turn
  (88% and 85%) and implicit caching is best effort. A measure fails only
  when it is worse than its budget by more than this margin: two turns of
  success, five points of cached share, a quarter call per edit.
*/
export const MARKUP_MODEL_NOISE_MARGINS: MarkupModelBudgets = {
  minCachedShare: 0.05,
  maxCallsPerEdit: 0.25,
  minEditSuccessRate: 0.08,
};

export interface MarkupModelBudgetFailure {
  key: keyof MarkupModelBudgets;
  measured: number;
  budget: number;
}

export function checkMarkupModelBudgets(
  measures: MarkupModelMeasures,
  budgets: MarkupModelBudgets,
): MarkupModelBudgetFailure[] {
  const failures: MarkupModelBudgetFailure[] = [];
  if (measures.cachedShare < budgets.minCachedShare - MARKUP_MODEL_NOISE_MARGINS.minCachedShare) {
    failures.push({ key: "minCachedShare", measured: measures.cachedShare, budget: budgets.minCachedShare });
  }
  if (measures.callsPerEdit > budgets.maxCallsPerEdit + MARKUP_MODEL_NOISE_MARGINS.maxCallsPerEdit) {
    failures.push({ key: "maxCallsPerEdit", measured: measures.callsPerEdit, budget: budgets.maxCallsPerEdit });
  }
  if (measures.editSuccessRate < budgets.minEditSuccessRate - MARKUP_MODEL_NOISE_MARGINS.minEditSuccessRate) {
    failures.push({ key: "minEditSuccessRate", measured: measures.editSuccessRate, budget: budgets.minEditSuccessRate });
  }
  return failures;
}

export function tightenMarkupModelBudgets(measures: MarkupModelMeasures, budgets: MarkupModelBudgets): MarkupModelBudgets {
  return {
    minCachedShare: Math.max(budgets.minCachedShare, measures.cachedShare),
    maxCallsPerEdit: Math.min(budgets.maxCallsPerEdit, measures.callsPerEdit),
    minEditSuccessRate: Math.max(budgets.minEditSuccessRate, measures.editSuccessRate),
  };
}
