import type { ModelMessage, UIMessage } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearClefRouteCache,
  getSkillsUsedSinceLastUserMessage,
  readRoutingInput,
  resolveSkillRoute,
  startClefSkillRoute,
  type PendingClefRoute,
} from "./chat-skill-route";
import type { ClefSkillRoute } from "./skill-routing";

vi.mock("@/lib/observability/posthog-server", () => ({ getPostHogServer: () => null }));

const telemetry = { traceId: "t1", distinctId: null, conversationId: null };
const env = { CLOUDFLARE_ACCOUNT_ID: "acct", CLOUDFLARE_API_TOKEN: "token" };

function ui(role: UIMessage["role"], text: string): Pick<UIMessage, "role" | "parts"> {
  return { role, parts: [{ type: "text", text }] };
}

function clefRoute(skillNames: string[], latencyMs = 250): ClefSkillRoute {
  return { skillNames, probabilities: {}, latencyMs, inputTokens: 400 };
}

describe("readRoutingInput", () => {
  it("routes on the latest user message with the assistant question it answers", () => {
    expect(
      readRoutingInput([
        ui("user", "make a launch email"),
        ui("assistant", "Want me to generate a hero image of the shoe?"),
        ui("user", "yes do that"),
      ]),
    ).toEqual({ request: "yes do that", previousAssistantText: "Want me to generate a hero image of the shoe?" });
  });

  it("keeps routing on the same user message during a continuation request", () => {
    expect(readRoutingInput([ui("user", "swap the logo"), ui("assistant", "")])).toEqual({ request: "swap the logo" });
  });

  it("returns null when there is no typed request", () => {
    expect(readRoutingInput([])).toBeNull();
    expect(readRoutingInput([{ role: "user", parts: [] }])).toBeNull();
  });
});

describe("getSkillsUsedSinceLastUserMessage", () => {
  it("keeps the skills of tools called since the latest user message only", () => {
    const messages: ModelMessage[] = [
      { role: "user", content: "earlier" },
      { role: "assistant", content: [{ type: "tool-call", toolCallId: "a", toolName: "readWebPage", input: {} }] },
      { role: "user", content: "now" },
      { role: "assistant", content: [{ type: "tool-call", toolCallId: "b", toolName: "generateImage", input: {} }] },
    ];
    expect(getSkillsUsedSinceLastUserMessage(messages)).toEqual(["images"]);
  });
});

describe("startClefSkillRoute", () => {
  const messages = [ui("user", "swap the hero photo")];

  it("does not call Clef on a mock run, without keys or without a request", () => {
    const route = vi.fn();
    expect(startClefSkillRoute({ messages, isMockRun: true, env, route })).toBeNull();
    expect(startClefSkillRoute({ messages, isMockRun: false, env: {}, route })).toBeNull();
    expect(startClefSkillRoute({ messages: [], isMockRun: false, env, route })).toBeNull();
    expect(route).not.toHaveBeenCalled();
  });

  it("starts the full Clef model on the latest request", () => {
    const route = vi.fn(async () => clefRoute(["images"]));
    const pending = startClefSkillRoute({ messages, isMockRun: false, env, route, now: () => 5 });
    expect(pending?.startedAtMs).toBe(5);
    expect(route).toHaveBeenCalledWith(
      expect.objectContaining({ model: "clef", request: "swap the hero photo", config: { accountId: "acct", apiToken: "token" } }),
    );
  });
});

describe("resolveSkillRoute", () => {
  it("uses the regex when Clef never started", async () => {
    const result = await resolveSkillRoute({ pending: null, regexSkillNames: ["layout"], telemetry });
    expect(result).toEqual({ skillNames: ["layout"], source: "regex", waitedMs: 0 });
  });

  it("replaces the regex with Clef's route when it lands inside the budget", async () => {
    const pending: PendingClefRoute = { promise: Promise.resolve(clefRoute(["images"])), startedAtMs: performance.now() };
    const result = await resolveSkillRoute({ pending, regexSkillNames: ["layout", "brand-and-style"], telemetry });
    expect(result.source).toBe("clef");
    expect(result.skillNames).toEqual(["images"]);
  });

  it("falls back to the regex once the budget from request start is spent", async () => {
    const pending: PendingClefRoute = {
      promise: new Promise<ClefSkillRoute>(() => undefined),
      startedAtMs: performance.now() - 1_000,
    };
    const result = await resolveSkillRoute({ pending, regexSkillNames: ["layout"], budgetMs: 800, telemetry });
    expect(result).toMatchObject({ skillNames: ["layout"], source: "regex-timeout" });
    expect(result.waitedMs).toBeLessThan(50);
  });

  it("falls back to the regex when Clef fails", async () => {
    const pending: PendingClefRoute = { promise: Promise.reject(new Error("401")), startedAtMs: performance.now() };
    pending.promise.catch(() => undefined);
    const result = await resolveSkillRoute({ pending, regexSkillNames: ["images"], telemetry });
    expect(result).toMatchObject({ skillNames: ["images"], source: "regex-error" });
  });
});

describe("Clef route memo across the continuation requests of one turn", () => {
  beforeEach(() => clearClefRouteCache());

  const turn = [ui("user", "swap the hero photo")];
  const continuation = [...turn, ui("assistant", "")];

  it("calls Clef once for a turn and reuses the result on its continuations", async () => {
    const route = vi.fn(async () => clefRoute(["images"]));
    const first = startClefSkillRoute({ messages: turn, isMockRun: false, env, route });
    await resolveSkillRoute({ pending: first, regexSkillNames: [], telemetry });
    await Promise.resolve();

    const second = startClefSkillRoute({ messages: continuation, isMockRun: false, env, route });
    const third = startClefSkillRoute({ messages: continuation, isMockRun: false, env, route });
    expect(route).toHaveBeenCalledTimes(1);
    await expect(resolveSkillRoute({ pending: second, regexSkillNames: ["layout"], telemetry })).resolves.toEqual({
      skillNames: ["images"],
      source: "cache",
      waitedMs: 0,
    });
    expect(third?.cachedSkillNames).toEqual(["images"]);
  });

  it("routes again for a different request", async () => {
    const route = vi.fn(async () => clefRoute(["images"]));
    const first = startClefSkillRoute({ messages: turn, isMockRun: false, env, route });
    await resolveSkillRoute({ pending: first, regexSkillNames: [], telemetry });
    await Promise.resolve();
    startClefSkillRoute({ messages: [ui("user", "add a footer")], isMockRun: false, env, route });
    expect(route).toHaveBeenCalledTimes(2);
  });

  it("does not memoize a failed route", async () => {
    const route = vi.fn(async () => {
      throw new Error("502");
    });
    const first = startClefSkillRoute({ messages: turn, isMockRun: false, env, route });
    await resolveSkillRoute({ pending: first, regexSkillNames: ["images"], telemetry });
    await Promise.resolve();
    startClefSkillRoute({ messages: continuation, isMockRun: false, env, route });
    expect(route).toHaveBeenCalledTimes(2);
  });
});
