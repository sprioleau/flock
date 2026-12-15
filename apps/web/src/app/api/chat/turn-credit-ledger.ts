import { createTtlCache, type TtlCache } from "./ttl-cache";

/*
  One user turn is one credit, however many POSTs it takes.

  A single typed message can fan out into several /api/chat requests: the
  client auto-continues after it applies tool results (up to
  MAX_AUTO_CONTINUATIONS_PER_TURN = 4) and resubmits after an approval. Each
  of those used to charge its own credit, so one question could cost up to five
  of a person's 5 (anonymous) or 25 (claimed) daily credits.

  The first request of a turn charges and records the turn here; a later
  CONTINUATION request (the history ends in an assistant message) of the same
  turn is let through without a second charge.

  Why this is not a hole: the key is derived from the request, which a client
  controls, so a client could replay a turn id with a forged trailing assistant
  message. What that buys is bounded twice. Free passes per recorded turn are
  capped (MAX_FREE_CONTINUATIONS_PER_TURN, a little above the legitimate
  4 continuations plus approval resubmits) and expire with the entry (TTL), and
  only a turn that was really charged on this instance can be continued free.
  The shared model budget (lib/model-budget.ts) still gates every provider call
  regardless. An instance that never saw the first request (serverless,
  restart) has no entry and charges as before, so the failure direction is
  charging, never silently free.
*/

export const MAX_FREE_CONTINUATIONS_PER_TURN = 8;
export const TURN_LEDGER_TTL_MS = 10 * 60 * 1000;
const MAX_LEDGER_ENTRIES = 2_000;

interface LedgerEntry {
  freeContinuationsUsed: number;
}

export interface TurnCreditLedger {
  recordChargedTurn(turnKey: string): void;
  /*
    True when this continuation rides on a turn already charged, and consumes
    one of that turn's free passes.
  */
  consumeFreeContinuation(turnKey: string): boolean;
}

export function createTurnCreditLedger(cache?: TtlCache<LedgerEntry>): TurnCreditLedger {
  const store =
    cache ?? createTtlCache<LedgerEntry>({ ttlMs: TURN_LEDGER_TTL_MS, maxEntries: MAX_LEDGER_ENTRIES });
  return {
    recordChargedTurn(turnKey) {
      store.set(turnKey, { freeContinuationsUsed: 0 });
    },
    consumeFreeContinuation(turnKey) {
      const entry = store.get(turnKey);
      if (entry === undefined || entry.freeContinuationsUsed >= MAX_FREE_CONTINUATIONS_PER_TURN) {
        return false;
      }
      entry.freeContinuationsUsed += 1;
      return true;
    },
  };
}

export const turnCreditLedger: TurnCreditLedger = createTurnCreditLedger();

/*
  Identity of one user turn: who (anonymous session), which thread, and the
  latest user message (its id, or its text when a client sent no ids). Null
  when there is no user message to anchor on.
*/
export function buildTurnKey({
  sessionId,
  threadId,
  messages,
}: {
  sessionId: string | null;
  threadId: string | undefined;
  messages: ReadonlyArray<{ id?: string; role: string; parts?: ReadonlyArray<{ type: string; text?: string }> }>;
}): string | null {
  const lastUser = messages.findLast((message) => message.role === "user");
  if (lastUser === undefined) return null;
  const anchor =
    typeof lastUser.id === "string" && lastUser.id.length > 0
      ? `id:${lastUser.id}`
      : `text:${(lastUser.parts ?? []).map((part) => (part.type === "text" ? (part.text ?? "") : "")).join(" ")}`;
  return `${sessionId ?? ""}|${threadId ?? ""}|${anchor}`;
}

export function isContinuationRequest(messages: ReadonlyArray<{ role: string }>): boolean {
  return messages[messages.length - 1]?.role === "assistant";
}
