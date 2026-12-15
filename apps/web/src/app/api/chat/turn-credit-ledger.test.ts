import { describe, expect, it } from "vitest";
import {
  buildTurnKey,
  createTurnCreditLedger,
  isContinuationRequest,
  MAX_FREE_CONTINUATIONS_PER_TURN,
} from "./turn-credit-ledger";
import { createTtlCache } from "./ttl-cache";

describe("createTtlCache", () => {
  it("expires entries and bounds its size", () => {
    let nowMs = 0;
    const cache = createTtlCache<number>({ ttlMs: 100, maxEntries: 2, now: () => nowMs });
    cache.set("a", 1);
    nowMs = 99;
    expect(cache.get("a")).toBe(1);
    nowMs = 100;
    expect(cache.get("a")).toBeUndefined();
    cache.set("x", 1);
    cache.set("y", 2);
    cache.set("z", 3);
    expect(cache.get("x")).toBeUndefined();
    expect(cache.get("z")).toBe(3);
  });
});

describe("turn credit ledger (one turn, one credit)", () => {
  const user = { id: "u1", role: "user", parts: [{ type: "text", text: "hello" }] };
  const assistant = { id: "a1", role: "assistant", parts: [] };

  it("lets continuations of a charged turn through, up to a cap", () => {
    const ledger = createTurnCreditLedger();
    ledger.recordChargedTurn("k");
    for (let index = 0; index < MAX_FREE_CONTINUATIONS_PER_TURN; index += 1) {
      expect(ledger.consumeFreeContinuation("k")).toBe(true);
    }
    expect(ledger.consumeFreeContinuation("k")).toBe(false);
  });

  it("never waives a turn it did not see charged", () => {
    expect(createTurnCreditLedger().consumeFreeContinuation("unknown")).toBe(false);
  });

  it("a new charge starts the turn's allowance over", () => {
    const ledger = createTurnCreditLedger();
    ledger.recordChargedTurn("k");
    for (let index = 0; index < MAX_FREE_CONTINUATIONS_PER_TURN; index += 1) ledger.consumeFreeContinuation("k");
    ledger.recordChargedTurn("k");
    expect(ledger.consumeFreeContinuation("k")).toBe(true);
  });

  it("keys a turn on session, thread and the latest user message", () => {
    const first = buildTurnKey({ sessionId: "s", threadId: "t", messages: [user] });
    const continuation = buildTurnKey({ sessionId: "s", threadId: "t", messages: [user, assistant] });
    expect(first).toBe(continuation);
    expect(buildTurnKey({ sessionId: "s", threadId: "t", messages: [{ ...user, id: "u2" }] })).not.toBe(first);
    expect(buildTurnKey({ sessionId: "other", threadId: "t", messages: [user] })).not.toBe(first);
    expect(buildTurnKey({ sessionId: "s", threadId: "t", messages: [assistant] })).toBeNull();
  });

  it("falls back to the message text when a client sends no ids", () => {
    const withoutId = { role: "user", parts: [{ type: "text", text: "hello" }] };
    expect(buildTurnKey({ sessionId: null, threadId: undefined, messages: [withoutId] })).toContain("text:hello");
  });

  it("treats a trailing assistant message as a continuation", () => {
    expect(isContinuationRequest([user])).toBe(false);
    expect(isContinuationRequest([user, assistant])).toBe(true);
  });
});
