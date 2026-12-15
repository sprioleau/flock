import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/*
  `pnpm --filter web bench:markup-model`

  Runs the scripted editing conversations against the real Gemini model at
  markup level 1 and level 2 and writes bench/results/markup-model.json and
  markup-model.md. See bench/README.md.

  The key comes from GOOGLE_GENERATIVE_AI_API_KEY in the environment or, when
  unset, from apps/web/.env.local (or the file named by BENCH_ENV_FILE). Only
  that key and GEMINI_MODEL_ID are read from the file, and neither is printed.
*/

const ENV_KEYS = ["GOOGLE_GENERATIVE_AI_API_KEY", "GEMINI_MODEL_ID"];

function readEnvFile(path) {
  if (!existsSync(path)) return {};
  const values = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match === null || !ENV_KEYS.includes(match[1])) continue;
    values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return values;
}

const envFile = process.env.BENCH_ENV_FILE ?? fileURLToPath(new URL("../.env.local", import.meta.url));
const fileValues = readEnvFile(envFile);
const env = { ...process.env };
for (const key of ENV_KEYS) {
  if ((env[key] ?? "") === "" && fileValues[key] !== undefined && fileValues[key] !== "") env[key] = fileValues[key];
}
if ((env.GOOGLE_GENERATIVE_AI_API_KEY ?? "") === "") {
  console.error(`No GOOGLE_GENERATIVE_AI_API_KEY in the environment or in ${envFile}.`);
  process.exit(2);
}

const result = spawnSync("pnpm", ["exec", "vitest", "run", "--config", "vitest.markup-model.config.ts"], {
  stdio: "inherit",
  env,
});
process.exit(result.status ?? 1);
