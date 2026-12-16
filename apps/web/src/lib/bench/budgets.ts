import type { Scoreboard } from "./scoreboard";

/*
  The ratchet: apps/web/bench/budgets.json holds the current value of each
  headline metric, and a metric may only move toward better. Costs may not
  rise above their budget. The cache metric is the count of input tokens
  outside the stable prefix, not the prefix share: a share falls when the
  prefix itself gets smaller, which would punish a real saving.

  Counts are exact (the scoreboard is deterministic), so there is no slack: a
  budget is the number from the last accepted run. An improvement should be
  locked in with `pnpm --filter web bench:tokens --update-budgets`.
*/

export interface Budgets {
  staticInstructionTokens: number;
  toolDeclarationTokensCore: number;
  toolDeclarationTokensWorstCase: number;
  repairRoundWorstCaseInputTokens: number;
  meanMarkupDocumentTokens: number;
  meanBrandBlockTokens: number;
  conversationCumulativeInputTokens: number;
  conversationUncachedInputTokens: number;
  conversationUncachedInputTokensToolsFirst: number;
  staticInstructionTokensLevel2: number;
  meanMarkupDocumentTokensLevel2: number;
  conversationCumulativeInputTokensLevel2: number;
  scriptedToolSetChanges: number;
  componentAutoIncludedBenchDocuments: number;
  staticInstructionTokensWithComponents: number;
  staticInstructionTokensWithComponentsLevel2: number;
}

export type BudgetKey = keyof Budgets;

interface BudgetMetric {
  key: BudgetKey;
  label: string;
  /*
    "lower": a cost, the budget is a ceiling. "higher": a share, the budget
    is a floor.
  */
  direction: "lower" | "higher";
  read: (scoreboard: Scoreboard) => number;
}

export const BUDGET_METRICS: readonly BudgetMetric[] = [
  {
    key: "staticInstructionTokens",
    label: "Static instructions (tokens)",
    direction: "lower",
    read: (scoreboard) => scoreboard.staticInstructionTokens,
  },
  {
    key: "toolDeclarationTokensCore",
    label: "Core tool declarations (tokens)",
    direction: "lower",
    read: (scoreboard) => scoreboard.toolDeclarationTokens.core,
  },
  {
    key: "toolDeclarationTokensWorstCase",
    label: "Worst-case tool declarations, all skills loaded (tokens)",
    direction: "lower",
    read: (scoreboard) => scoreboard.toolDeclarationTokens.worstCase,
  },
  {
    key: "repairRoundWorstCaseInputTokens",
    label: "Worst-case repair round input: system plus the one failed tool (tokens)",
    direction: "lower",
    read: (scoreboard) => scoreboard.repairRound.afterWorstCaseInputTokens,
  },
  {
    key: "meanMarkupDocumentTokens",
    label: "Mean markup document (tokens)",
    direction: "lower",
    read: (scoreboard) => scoreboard.documentTokens.mean.markup,
  },
  {
    key: "meanBrandBlockTokens",
    label: "Mean brand block (tokens)",
    direction: "lower",
    read: (scoreboard) => scoreboard.brandBlockTokens.mean,
  },
  {
    key: "conversationCumulativeInputTokens",
    label: "Conversation cumulative input (tokens)",
    direction: "lower",
    read: (scoreboard) => scoreboard.conversation.cumulativeInputTokens,
  },
  {
    key: "conversationUncachedInputTokens",
    label: "Conversation input outside the stable prefix (tokens)",
    direction: "lower",
    read: (scoreboard) => scoreboard.conversation.cumulativeUncachedInputTokens,
  },
  {
    key: "conversationUncachedInputTokensToolsFirst",
    label: "Conversation input outside the stable prefix, tools before system as Gemini caches (tokens)",
    direction: "lower",
    read: (scoreboard) => scoreboard.conversation.cumulativeUncachedInputTokensToolsFirst,
  },
  {
    key: "staticInstructionTokensLevel2",
    label: "Level 2: static instructions (tokens)",
    direction: "lower",
    read: (scoreboard) => scoreboard.level2.staticInstructionTokens,
  },
  {
    key: "meanMarkupDocumentTokensLevel2",
    label: "Level 2: mean markup document (tokens)",
    direction: "lower",
    read: (scoreboard) => scoreboard.level2.documentTokens.meanMarkup,
  },
  {
    key: "conversationCumulativeInputTokensLevel2",
    label: "Level 2: conversation cumulative input (tokens)",
    direction: "lower",
    read: (scoreboard) => scoreboard.level2.conversation.cumulativeInputTokens,
  },
  {
    key: "scriptedToolSetChanges",
    label: "Scripted bench turns whose declared tool set changed (each one empties Gemini's implicit cache)",
    direction: "lower",
    read: (scoreboard) => scoreboard.scriptedToolSetChanges,
  },
  {
    key: "componentAutoIncludedBenchDocuments",
    label: "Bench documents sent the component grammar (should stay 0)",
    direction: "lower",
    read: (scoreboard) => scoreboard.componentInstances.autoIncluded.benchDocuments,
  },
  {
    key: "staticInstructionTokensWithComponents",
    label: "Static instructions with the auto-included component grammar (tokens)",
    direction: "lower",
    read: (scoreboard) => scoreboard.componentInstances.staticInstructionTokens.level1,
  },
  {
    key: "staticInstructionTokensWithComponentsLevel2",
    label: "Level 2: static instructions with the auto-included component grammar (tokens)",
    direction: "lower",
    read: (scoreboard) => scoreboard.componentInstances.staticInstructionTokens.level2,
  },
];

export function readBudgetValues(scoreboard: Scoreboard): Budgets {
  return Object.fromEntries(BUDGET_METRICS.map((metric) => [metric.key, metric.read(scoreboard)])) as unknown as Budgets;
}

export interface BudgetViolation {
  key: BudgetKey;
  label: string;
  budget: number;
  actual: number;
  message: string;
}

function isWorse({ metric, actual, budget }: { metric: BudgetMetric; actual: number; budget: number }): boolean {
  return metric.direction === "lower" ? actual > budget : actual < budget;
}

/*
  Every metric that is worse than its budget, each with a message that says
  what to do about it.
*/
export function findBudgetViolations(scoreboard: Scoreboard, budgets: Budgets): BudgetViolation[] {
  return BUDGET_METRICS.flatMap((metric) => {
    const actual = metric.read(scoreboard);
    const budget = budgets[metric.key];
    if (!isWorse({ metric, actual, budget })) return [];
    const word = metric.direction === "lower" ? "above its budget" : "below its floor";
    return [
      {
        key: metric.key,
        label: metric.label,
        budget,
        actual,
        message: `${metric.label} is ${actual}, ${word} of ${budget}. Make the prompt smaller, or if the increase is intended re-run \`pnpm --filter web bench:tokens --update-budgets --allow-regression\` and explain it in the commit.`,
      },
    ];
  });
}

export interface TightenResult {
  budgets: Budgets;
  /*
    Metrics that got better and were locked in.
  */
  tightened: BudgetKey[];
  /*
    Metrics that are worse than their budget. Without allowRegression the
    budget is left alone and the caller must treat this as a failure.
  */
  regressions: BudgetViolation[];
}

/*
  The new budgets for a scoreboard. A metric that improved is locked in at
  its new value; a metric that is unchanged stays; a metric that got worse
  stays at its old budget unless `isRegressionAllowed`, in which case it is
  raised to the new value.
*/
export function tightenBudgets({
  scoreboard,
  budgets,
  isRegressionAllowed,
}: {
  scoreboard: Scoreboard;
  budgets: Budgets;
  isRegressionAllowed: boolean;
}): TightenResult {
  const next: Budgets = { ...budgets };
  const tightened: BudgetKey[] = [];
  const regressions = findBudgetViolations(scoreboard, budgets);
  for (const metric of BUDGET_METRICS) {
    const actual = metric.read(scoreboard);
    const budget = budgets[metric.key];
    if (isWorse({ metric, actual, budget })) {
      if (isRegressionAllowed) next[metric.key] = actual;
    } else if (actual !== budget) {
      next[metric.key] = actual;
      tightened.push(metric.key);
    }
  }
  return { budgets: next, tightened, regressions };
}
