import { defineConfig } from "vitest/config";
import baseConfig from "./vitest.config";

/*
  Runs only the visual judge script (src/lib/bench/visual/run-visual.script.ts)
  with the app's aliases. Used by scripts/bench-visual.mjs.
*/
export default defineConfig({
  ...baseConfig,
  test: {
    ...baseConfig.test,
    include: ["src/lib/bench/visual/run-visual.script.ts"],
  },
});
