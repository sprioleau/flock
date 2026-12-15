import { beforeAll, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/content-ingestion/ingest-page", () => ({
  readWebPage: async () => ({}),
  ingestPage: async () => ({}),
}));

import {
  findQualityViolations,
  tightenQualityBudgets,
  type QualityBudgets,
} from "./budgets";
import { readQualityBudgets } from "./files";
import { computeQualityScoreboard, type QualityScoreboard } from "./scoreboard";

/*
  The quality ratchet. If this fails, a bench email scores lower (or has more
  blockers) than bench/quality-budgets.json allows. See bench/README.md.
*/

let scoreboard: QualityScoreboard;
beforeAll(async () => {
  scoreboard = await computeQualityScoreboard();
});

function exactBudgets(): QualityBudgets {
  return Object.fromEntries(
    scoreboard.entries.map((entry) => [
      entry.name,
      { minScore: entry.score, maxBlockers: entry.blockers },
    ]),
  );
}

describe("quality budgets", () => {
  test("no bench email scores below its floor", () => {
    const violations = findQualityViolations(scoreboard, readQualityBudgets());
    expect(
      violations.map((violation) => violation.message),
      "Quality dropped. Run `pnpm --filter web bench:quality` to see the defects.",
    ).toEqual([]);
  });

  test("every fixture has a budget", () => {
    expect(Object.keys(readQualityBudgets()).sort()).toEqual(
      scoreboard.entries.map((entry) => entry.name).sort(),
    );
  });
});

describe("quality ratchet", () => {
  test("flags a score below the floor", () => {
    const first = scoreboard.entries[0];
    if (first === undefined) throw new Error("no fixtures");
    const budgets = {
      ...exactBudgets(),
      [first.name]: { minScore: 101, maxBlockers: first.blockers },
    };
    const violations = findQualityViolations(scoreboard, budgets);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("below its floor");
  });

  test("flags more blockers than allowed", () => {
    const withBlockers = scoreboard.entries.find((entry) => entry.blockers > 0);
    if (withBlockers === undefined) return;
    const budgets = {
      ...exactBudgets(),
      [withBlockers.name]: { minScore: 0, maxBlockers: 0 },
    };
    expect(
      findQualityViolations(scoreboard, budgets).map(
        (violation) => violation.name,
      ),
    ).toContain(withBlockers.name);
  });

  test("raises a floor when a score improved", () => {
    const first = scoreboard.entries[0];
    if (first === undefined) throw new Error("no fixtures");
    const loose = {
      ...exactBudgets(),
      [first.name]: { minScore: 0, maxBlockers: 99 },
    };
    const result = tightenQualityBudgets({
      scoreboard,
      budgets: loose,
      isRegressionAllowed: false,
    });
    expect(result.budgets[first.name]).toEqual({
      minScore: first.score,
      maxBlockers: first.blockers,
    });
    expect(result.tightened).toEqual([first.name]);
  });

  test("never loosens a budget without the explicit flag", () => {
    const first = scoreboard.entries[0];
    if (first === undefined) throw new Error("no fixtures");
    const strict = {
      ...exactBudgets(),
      [first.name]: { minScore: 101, maxBlockers: 0 },
    };
    const refused = tightenQualityBudgets({
      scoreboard,
      budgets: strict,
      isRegressionAllowed: false,
    });
    expect(refused.budgets).toEqual(strict);
    expect(refused.regressions.map((violation) => violation.name)).toContain(
      first.name,
    );
    const allowed = tightenQualityBudgets({
      scoreboard,
      budgets: strict,
      isRegressionAllowed: true,
    });
    expect(allowed.budgets[first.name]).toEqual({
      minScore: first.score,
      maxBlockers: first.blockers,
    });
  });
});
