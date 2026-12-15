import { defineConfig } from "vitest/config";
import baseConfig from "./vitest.config";

/**
 * Runs only the quality script (src/lib/bench/quality/run-quality.script.ts)
 * with the app's aliases and stubs. Used by scripts/bench-quality.mjs.
 */
export default defineConfig({
  ...baseConfig,
  test: {
    ...baseConfig.test,
    include: ["src/lib/bench/quality/run-quality.script.ts"],
  },
});
