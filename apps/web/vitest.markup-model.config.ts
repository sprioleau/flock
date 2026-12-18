import { defineConfig } from "vitest/config";
import baseConfig from "./vitest.config";

/*
  Runs only the real-model markup bench (src/lib/bench/run-markup-model.script.ts)
  with the app's aliases and stubs. Used by scripts/bench-markup-model.mjs;
  the normal `pnpm test` never loads it.
*/
export default defineConfig({
  ...baseConfig,
  test: {
    ...baseConfig.test,
    include: ["src/lib/bench/run-markup-model.script.ts"],
  },
});
