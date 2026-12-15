import { spawnSync } from "node:child_process";

/*
  `pnpm --filter web bench:tokens [--update-budgets [--allow-regression]]`

  Computes the token scoreboard and writes bench/results/scoreboard.json and
  scoreboard.md. With --update-budgets it also lowers bench/budgets.json to
  any improvement; it never raises a budget unless --allow-regression is
  given as well. See bench/README.md.

  The work runs under vitest because that is what already resolves the app's
  "@/" aliases and test stubs without a new runner dependency.
*/

const flags = new Set(process.argv.slice(2));
const knownFlags = new Set(["--update-budgets", "--allow-regression"]);
const unknownFlags = [...flags].filter((flag) => !knownFlags.has(flag));
if (unknownFlags.length > 0) {
  console.error(`Unknown flag(s): ${unknownFlags.join(", ")}. Known: ${[...knownFlags].join(", ")}.`);
  process.exit(2);
}
if (flags.has("--allow-regression") && !flags.has("--update-budgets")) {
  console.error("--allow-regression only means something together with --update-budgets.");
  process.exit(2);
}

const result = spawnSync("pnpm", ["exec", "vitest", "run", "--config", "vitest.bench.config.ts"], {
  stdio: "inherit",
  env: {
    ...process.env,
    BENCH_UPDATE_BUDGETS: flags.has("--update-budgets") ? "1" : "0",
    BENCH_ALLOW_REGRESSION: flags.has("--allow-regression") ? "1" : "0",
  },
});
process.exit(result.status ?? 1);
