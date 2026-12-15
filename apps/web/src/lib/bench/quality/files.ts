import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { QualityBudgets } from "./budgets";

const BENCH_DIRECTORY = fileURLToPath(
  new URL("../../../../bench/", import.meta.url),
);

export const QUALITY_BUDGETS_PATH = `${BENCH_DIRECTORY}quality-budgets.json`;
export const QUALITY_JSON_PATH = `${BENCH_DIRECTORY}results/quality.json`;
export const QUALITY_MARKDOWN_PATH = `${BENCH_DIRECTORY}results/quality.md`;

export function readQualityBudgets(): QualityBudgets {
  return JSON.parse(
    readFileSync(QUALITY_BUDGETS_PATH, "utf8"),
  ) as QualityBudgets;
}
