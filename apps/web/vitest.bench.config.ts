import { defineConfig } from "vitest/config";
import baseConfig from "./vitest.config";

/**
 * Runs only the scoreboard script (src/lib/bench/run-scoreboard.script.ts),
 * with the same aliases and stubs as the unit tests. Used by
 * scripts/bench-tokens.mjs; the normal `pnpm test` never loads it.
 */
export default defineConfig({
  ...baseConfig,
  test: {
    ...baseConfig.test,
    include: ["src/lib/bench/run-scoreboard.script.ts"],
  },
});
