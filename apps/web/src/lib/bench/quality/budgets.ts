import type { QualityScoreboard } from "./scoreboard";

/*
  The quality ratchet: bench/quality-budgets.json holds, per fixture, the
  lowest acceptable score and the most blockers allowed. A budget may only
  tighten: the floor goes up, the blocker ceiling goes down. The judge is
  deterministic, so there is no slack.
*/

export interface QualityBudget {
  minScore: number;
  maxBlockers: number;
}

export type QualityBudgets = Record<string, QualityBudget>;

export interface QualityViolation {
  name: string;
  message: string;
}

const FIX =
  "Fix the email, or if the drop is intended re-run `pnpm --filter web bench:quality --update-budgets --allow-regression` and explain it in the commit.";

export function findQualityViolations(
  scoreboard: QualityScoreboard,
  budgets: QualityBudgets,
): QualityViolation[] {
  return scoreboard.entries.flatMap((entry) => {
    const budget = budgets[entry.name];
    if (budget === undefined) {
      return [
        {
          name: entry.name,
          message: `${entry.name} has no quality budget. Run \`pnpm --filter web bench:quality --update-budgets\` to add it.`,
        },
      ];
    }
    const out: QualityViolation[] = [];
    if (entry.score < budget.minScore)
      out.push({
        name: entry.name,
        message: `${entry.name} scores ${entry.score}, below its floor of ${budget.minScore}. ${FIX}`,
      });
    if (entry.blockers > budget.maxBlockers)
      out.push({
        name: entry.name,
        message: `${entry.name} has ${entry.blockers} blocker(s), above its limit of ${budget.maxBlockers}. ${FIX}`,
      });
    return out;
  });
}

export interface QualityTightenResult {
  budgets: QualityBudgets;
  tightened: string[];
  regressions: QualityViolation[];
}

/*
  Improvements are locked in, unchanged budgets stay, a worse fixture keeps
  its old budget unless regressions are allowed. A fixture with no budget yet
  gets one at its current numbers.
*/
export function tightenQualityBudgets({
  scoreboard,
  budgets,
  isRegressionAllowed,
}: {
  scoreboard: QualityScoreboard;
  budgets: QualityBudgets;
  isRegressionAllowed: boolean;
}): QualityTightenResult {
  const next: QualityBudgets = { ...budgets };
  const tightened: string[] = [];
  const regressions = findQualityViolations(scoreboard, budgets).filter(
    (violation) => budgets[violation.name] !== undefined,
  );
  for (const entry of scoreboard.entries) {
    const budget = budgets[entry.name];
    if (budget === undefined) {
      next[entry.name] = { minScore: entry.score, maxBlockers: entry.blockers };
      tightened.push(entry.name);
      continue;
    }
    const isWorse =
      entry.score < budget.minScore || entry.blockers > budget.maxBlockers;
    if (isWorse) {
      if (isRegressionAllowed)
        next[entry.name] = {
          minScore: entry.score,
          maxBlockers: entry.blockers,
        };
      continue;
    }
    if (entry.score > budget.minScore || entry.blockers < budget.maxBlockers) {
      next[entry.name] = { minScore: entry.score, maxBlockers: entry.blockers };
      tightened.push(entry.name);
    }
  }
  return { budgets: next, tightened, regressions };
}
