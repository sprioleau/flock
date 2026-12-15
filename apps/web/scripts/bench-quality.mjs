import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolve } from "node:path";

/*
  `pnpm --filter web bench:quality [--update-budgets [--allow-regression]]`
  `pnpm --filter web bench:quality --dir <folder>`

  Scores the bench fixtures (rendered with renderToHTML) with the rules-based
  quality judge, writes bench/results/quality.json and quality.md, and with
  --update-budgets tightens bench/quality-budgets.json (never loosens unless
  --allow-regression is also given). With --dir it scores every .html file in
  a folder and prints a markdown table; nothing is written or ratcheted.
  See bench/README.md. Runs under vitest for the "@/" aliases, like bench:tokens.
*/

const args = process.argv.slice(2);
let directory = null;
const flags = new Set();
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg === "--dir") {
    directory = args[index + 1] ?? null;
    index += 1;
  } else flags.add(arg);
}
const knownFlags = new Set(["--update-budgets", "--allow-regression"]);
const unknownFlags = [...flags].filter((flag) => !knownFlags.has(flag));
if (unknownFlags.length > 0) {
  console.error(
    `Unknown flag(s): ${unknownFlags.join(", ")}. Known: ${[...knownFlags].join(", ")}, --dir <folder>.`,
  );
  process.exit(2);
}
if (flags.has("--allow-regression") && !flags.has("--update-budgets")) {
  console.error(
    "--allow-regression only means something together with --update-budgets.",
  );
  process.exit(2);
}
if (args.includes("--dir")) {
  if (directory === null || directory.startsWith("--")) {
    console.error("--dir needs a folder.");
    process.exit(2);
  }
  directory = resolve(process.env.INIT_CWD ?? process.cwd(), directory);
  if (!existsSync(directory) || !statSync(directory).isDirectory()) {
    console.error(`Not a folder: ${directory}`);
    process.exit(2);
  }
  if (flags.size > 0) {
    console.error(
      "--dir does not combine with --update-budgets or --allow-regression.",
    );
    process.exit(2);
  }
}

const outDirectory = mkdtempSync(join(tmpdir(), "bench-quality-"));
const outPath = join(outDirectory, "out.txt");
const result = spawnSync(
  "pnpm",
  ["exec", "vitest", "run", "--config", "vitest.quality.config.ts"],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      QUALITY_OUT: outPath,
      QUALITY_DIR: directory ?? "",
      BENCH_UPDATE_BUDGETS: flags.has("--update-budgets") ? "1" : "0",
      BENCH_ALLOW_REGRESSION: flags.has("--allow-regression") ? "1" : "0",
    },
  },
);
if (existsSync(outPath)) process.stdout.write(readFileSync(outPath, "utf8"));
rmSync(outDirectory, { recursive: true, force: true });
process.exit(result.status ?? 1);
