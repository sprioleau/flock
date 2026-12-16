import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Budgets } from "./budgets";

/*
  Where the scoreboard keeps its files, relative to apps/web.
*/
const BENCH_DIRECTORY = fileURLToPath(new URL("../../../bench/", import.meta.url));

export const BUDGETS_PATH = `${BENCH_DIRECTORY}budgets.json`;
export const MARKUP_MODEL_BUDGETS_PATH = `${BENCH_DIRECTORY}markup-model-budgets.json`;
export const RESULTS_DIRECTORY = `${BENCH_DIRECTORY}results/`;
export const SCOREBOARD_JSON_PATH = `${RESULTS_DIRECTORY}scoreboard.json`;
export const SCOREBOARD_MARKDOWN_PATH = `${RESULTS_DIRECTORY}scoreboard.md`;

export function readBudgets(): Budgets {
  return JSON.parse(readFileSync(BUDGETS_PATH, "utf8")) as Budgets;
}
