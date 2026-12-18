import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/*
  `pnpm --filter web bench:visual <left.jpg> <right.jpg>`
  `pnpm --filter web bench:visual --calibrate <labels folder>`
  `pnpm --filter web bench:visual --batch <batch folder>`
  `pnpm --filter web bench:visual --compare <batch folder> <other batch folder>`
  Options: --prompt <version>, --model <gemini model>, --refs <crops folder>,
  --env-file <file with GOOGLE_GENERATIVE_AI_API_KEY>, --delay <ms>,
  --cache-only (report what is cached, call nothing; for runs in progress).

  Pairwise visual judge: asks Gemini which of two rendered emails is better,
  against a few reference crops of good brand email. Pair mode prints the JSON
  verdict. --calibrate judges every pair in <folder>/labels.json in both orders
  and prints agreement with the labels. --batch judges AB, BC and AC for every
  brand in <folder>/jpg in both orders and writes <folder>/visual.json and
  visual.md. --calibrate may be given several times; each folder is reported
  and so is the union. --compare judges each draft present in both folders
  (same slug and letter) once, sides chosen per draft, and writes
  visual-vs-<first folder name>.json and .md into the second folder.
  Answers are cached in bench/.visual-cache (git-ignored).
  See bench/README.md. Runs under vitest like bench:quality.
*/

const args = process.argv.slice(2);
const valueFlags = new Map([
  ["--calibrate", "VISUAL_DIR"],
  ["--batch", "VISUAL_DIR"],
  ["--compare", "VISUAL_DIR"],
  ["--prompt", "VISUAL_PROMPT"],
  ["--model", "VISUAL_MODEL"],
  ["--refs", "VISUAL_REFS"],
  ["--env-file", "VISUAL_ENV_FILE"],
  ["--delay", "VISUAL_DELAY_MS"],
]);
const pathFlags = new Set([
  "--calibrate",
  "--batch",
  "--compare",
  "--refs",
  "--env-file",
]);
/* --calibrate may repeat; --compare takes two folders. */
const listFlags = new Set(["--calibrate", "--compare"]);
const base = process.env.INIT_CWD ?? process.cwd();
const environment = {};
const positional = [];
let mode = "pair";
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (valueFlags.has(arg)) {
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) {
      console.error(`${arg} needs a value.`);
      process.exit(2);
    }
    const resolved = pathFlags.has(arg) ? resolve(base, value) : value;
    const key = valueFlags.get(arg);
    environment[key] =
      listFlags.has(arg) && environment[key] !== undefined
        ? `${environment[key]}\n${resolved}`
        : resolved;
    if (arg === "--calibrate") mode = "calibrate";
    if (arg === "--batch") mode = "batch";
    if (arg === "--compare") {
      mode = "compare";
      const other = args[index + 2];
      if (other === undefined || other.startsWith("--")) {
        console.error("--compare needs two batch folders.");
        process.exit(2);
      }
      environment[key] = `${environment[key]}\n${resolve(base, other)}`;
      index += 1;
    }
    index += 1;
  } else if (arg === "--cache-only") {
    environment.VISUAL_CACHE_ONLY = "1";
  } else if (arg.startsWith("--")) {
    console.error(
      `Unknown flag ${arg}. Known: ${[...valueFlags.keys()].join(", ")}.`,
    );
    process.exit(2);
  } else positional.push(resolve(base, arg));
}
if (mode === "pair") {
  if (positional.length !== 2) {
    console.error(
      "Give two email images, or --calibrate <folder>, or --batch <folder>.",
    );
    process.exit(2);
  }
  [environment.VISUAL_LEFT, environment.VISUAL_RIGHT] = positional;
} else if (positional.length > 0) {
  console.error(`--${mode} takes no image paths.`);
  process.exit(2);
}
for (const path of [
  ...positional,
  ...(environment.VISUAL_DIR ?? "").split("\n"),
].filter(Boolean)) {
  if (!existsSync(path)) {
    console.error(`Not found: ${path}`);
    process.exit(2);
  }
}

const outDirectory = mkdtempSync(join(tmpdir(), "bench-visual-"));
const outPath = join(outDirectory, "out.txt");
const result = spawnSync(
  "pnpm",
  ["exec", "vitest", "run", "--config", "vitest.visual.config.ts"],
  {
    stdio: "inherit",
    env: { ...process.env, ...environment, VISUAL_MODE: mode, VISUAL_OUT: outPath },
  },
);
if (existsSync(outPath)) process.stdout.write(readFileSync(outPath, "utf8"));
rmSync(outDirectory, { recursive: true, force: true });
process.exit(result.status ?? 1);
