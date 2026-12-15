import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "vitest";
import { vi } from "vitest";
import { BUDGETS_PATH, readBudgets, RESULTS_DIRECTORY, SCOREBOARD_JSON_PATH, SCOREBOARD_MARKDOWN_PATH } from "./bench-files";
import { BUDGET_METRICS, readBudgetValues, tightenBudgets } from "./budgets";
import { formatScoreboardMarkdown } from "./format-markdown";
import { computeScoreboard } from "./scoreboard";

/*
  The body of `pnpm --filter web bench:tokens` (scripts/bench-tokens.mjs runs
  this file under vitest, which already resolves the app's path aliases and
  stubs). It is not a *.test.ts file, so the normal `pnpm test` skips it.

  Flags arrive as environment variables set by the wrapper:
    BENCH_UPDATE_BUDGETS=1   lock in improvements (never loosens)
    BENCH_ALLOW_REGRESSION=1 with the above, also accept worse numbers
*/

vi.mock("@/lib/content-ingestion/ingest-page", () => ({ readWebPage: async () => ({}), ingestPage: async () => ({}) }));

test("write the token scoreboard", async () => {
  const isUpdatingBudgets = process.env.BENCH_UPDATE_BUDGETS === "1";
  const isRegressionAllowed = process.env.BENCH_ALLOW_REGRESSION === "1";
  const scoreboard = await computeScoreboard();

  let budgets = readBudgets();
  let failureMessage: string | null = null;
  if (isUpdatingBudgets) {
    const result = tightenBudgets({ scoreboard, budgets, isRegressionAllowed });
    if (result.regressions.length > 0 && !isRegressionAllowed) {
      failureMessage = `Budgets not updated: ${result.regressions.length} metric(s) got worse.\n${result.regressions.map((violation) => `- ${violation.message}`).join("\n")}\nRe-run with --allow-regression to raise them on purpose.`;
    } else {
      budgets = result.budgets;
      writeFileSync(BUDGETS_PATH, `${JSON.stringify(budgets, null, 2)}\n`);
      console.log(`Budgets updated. Tightened: ${result.tightened.join(", ") || "none"}.`);
      if (result.regressions.length > 0) {
        console.log(`Raised on purpose: ${result.regressions.map((violation) => violation.key).join(", ")}.`);
      }
    }
  }

  mkdirSync(RESULTS_DIRECTORY, { recursive: true });
  writeFileSync(SCOREBOARD_JSON_PATH, `${JSON.stringify(scoreboard, null, 2)}\n`);
  writeFileSync(SCOREBOARD_MARKDOWN_PATH, formatScoreboardMarkdown(scoreboard, budgets));

  const current = readBudgetValues(scoreboard);
  console.log(BUDGET_METRICS.map((metric) => `${metric.label}: ${current[metric.key]} (budget ${budgets[metric.key]})`).join("\n"));
  console.log(`Wrote ${SCOREBOARD_JSON_PATH} and ${SCOREBOARD_MARKDOWN_PATH}`);
  if (failureMessage !== null) throw new Error(failureMessage);
}, 120_000);
