import { beforeAll, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/content-ingestion/ingest-page", () => ({ readWebPage: async () => ({}), ingestPage: async () => ({}) }));

import { readBudgets } from "./bench-files";
import { findBudgetViolations, readBudgetValues, tightenBudgets, type Budgets } from "./budgets";
import { computeScoreboard, type Scoreboard } from "./scoreboard";

/*
  The ratchet. If this fails, the prompt got more expensive (or the prefix
  cache-friendlier share fell) since bench/budgets.json was last set. See
  bench/README.md for what to do.
*/

let scoreboard: Scoreboard;
beforeAll(async () => {
  scoreboard = await computeScoreboard();
});

describe("token budgets", () => {
  test("no headline metric is worse than its budget", () => {
    const violations = findBudgetViolations(scoreboard, readBudgets());
    expect(
      violations.map((violation) => violation.message),
      "Token budget exceeded. Run `pnpm --filter web bench:tokens` to see the full scoreboard.",
    ).toEqual([]);
  });
});

describe("budget ratchet", () => {
  function budgetsFor(overrides: Partial<Budgets>): Budgets {
    return { ...readBudgetValues(scoreboard), ...overrides };
  }

  test("flags a cost above its budget with an actionable message", () => {
    const violations = findBudgetViolations(scoreboard, budgetsFor({ staticInstructionTokens: 1 }));
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("above its budget");
    expect(violations[0]?.message).toContain("--allow-regression");
  });

  test("flags uncached conversation input above its budget", () => {
    const violations = findBudgetViolations(scoreboard, budgetsFor({ conversationUncachedInputTokens: 1 }));
    expect(violations.map((violation) => violation.key)).toEqual(["conversationUncachedInputTokens"]);
    expect(violations[0]?.message).toContain("above its budget");
  });

  test("lowers every budget whose number improved", () => {
    const loose = budgetsFor({ meanBrandBlockTokens: 99_999, conversationUncachedInputTokens: 9_999_999 });
    const result = tightenBudgets({ scoreboard, budgets: loose, isRegressionAllowed: false });
    expect(result.budgets.meanBrandBlockTokens).toBe(scoreboard.brandBlockTokens.mean);
    expect(result.budgets.conversationUncachedInputTokens).toBe(scoreboard.conversation.cumulativeUncachedInputTokens);
    expect(result.tightened.sort()).toEqual(["conversationUncachedInputTokens", "meanBrandBlockTokens"]);
    expect(result.regressions).toEqual([]);
  });

  test("never raises a budget without the explicit flag", () => {
    const strict = budgetsFor({ staticInstructionTokens: 10, conversationUncachedInputTokens: 1 });
    const refused = tightenBudgets({ scoreboard, budgets: strict, isRegressionAllowed: false });
    expect(refused.budgets).toEqual(strict);
    expect(refused.regressions.map((violation) => violation.key).sort()).toEqual([
      "conversationUncachedInputTokens",
      "staticInstructionTokens",
    ]);
    const allowed = tightenBudgets({ scoreboard, budgets: strict, isRegressionAllowed: true });
    expect(allowed.budgets.staticInstructionTokens).toBe(scoreboard.staticInstructionTokens);
    expect(allowed.budgets.conversationUncachedInputTokens).toBe(scoreboard.conversation.cumulativeUncachedInputTokens);
  });
});
