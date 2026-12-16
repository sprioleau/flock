import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import {
  combineOrders,
  rankDrafts,
  summarizeAgreement,
  type LabeledPair,
} from "./agreement";
import { formatAgreement, formatBatch, type BatchBrandResult } from "./format";
import {
  createStats,
  CacheMissError,
  DailyQuotaError,
  DEFAULT_VISUAL_MODEL,
  judgePair,
  readApiKey,
  type JudgeContext,
} from "./gemini";
import { DEFAULT_PROMPT_VERSION, REFERENCE_CROPS } from "./prompt";
import {
  compareOutcome,
  isFirstBatchOnLeft,
  tallyOutcomes,
  type CompareOutcome,
} from "./compare";
import type { VisualVerdict, VisualWinner } from "./types";

/*
  The body of `pnpm --filter web bench:visual` (scripts/bench-visual.mjs runs
  this file under vitest, like bench:quality). Not a *.test.ts file, so
  `pnpm test` skips it and never calls the model.

  Environment set by the wrapper:
    VISUAL_MODE=pair|calibrate|batch
    VISUAL_LEFT, VISUAL_RIGHT   two email images (pair mode)
    VISUAL_DIR                  labels folder (calibrate) or batch folder
    VISUAL_PROMPT               prompt version, default DEFAULT_PROMPT_VERSION
    VISUAL_MODEL                Gemini model, default DEFAULT_VISUAL_MODEL
    VISUAL_REFS                 folder holding REFERENCE_CROPS
    VISUAL_ENV_FILE             env file to read the key from when it is not set
    VISUAL_DELAY_MS             pause between calls, default 4000
    VISUAL_OUT                  where to put printed text (vitest swallows console)
*/

const WEB_DIRECTORY = fileURLToPath(new URL("../../../../", import.meta.url));
const CACHE_DIRECTORY = join(WEB_DIRECTORY, "bench", ".visual-cache");
const DEFAULT_REFERENCE_DIRECTORY =
  "/Users/temiloluwaprioleau/dev/flock/docs/email-love-audit-2026-12-15/crops";

function say(text: string): void {
  const out = process.env.VISUAL_OUT;
  if (out !== undefined && out !== "") appendFileSync(out, `${text}\n`);
  else console.log(text);
}

function progress(text: string): void {
  process.stderr.write(`${text}\n`);
}

function env(name: string): string {
  return process.env[name] ?? "";
}

function buildContext(): JudgeContext {
  const referenceDirectory = env("VISUAL_REFS") || DEFAULT_REFERENCE_DIRECTORY;
  const referencePaths = REFERENCE_CROPS.map((name) => join(referenceDirectory, name));
  const missing = referencePaths.filter((path) => !existsSync(path));
  if (missing.length > 0) {
    throw new Error(
      `Reference crops not found (pass --refs <folder>): ${missing.join(", ")}`,
    );
  }
  return {
    /* A cache-only run never calls the model, so it needs no key. */
    apiKey:
      env("VISUAL_CACHE_ONLY") === "1"
        ? ""
        : readApiKey(env("VISUAL_ENV_FILE") || join(WEB_DIRECTORY, ".env.local")),
    model: env("VISUAL_MODEL") || DEFAULT_VISUAL_MODEL,
    version: env("VISUAL_PROMPT") || DEFAULT_PROMPT_VERSION,
    cacheDirectory: CACHE_DIRECTORY,
    referencePaths,
    delayMs: Number(env("VISUAL_DELAY_MS") || 4000),
    isCacheOnly: env("VISUAL_CACHE_ONLY") === "1",
    log: progress,
  };
}

type Label = {
  pair?: string;
  note?: string;
  slug: string;
  left: string;
  right: string;
  choice: VisualWinner;
};

test(
  "visual judge",
  async () => {
    const mode = env("VISUAL_MODE");
    const context = buildContext();
    const stats = createStats();
    const judge = { ...context, stats };

    if (mode === "pair") {
      const verdict = await judgePair(judge, {
        leftPath: env("VISUAL_LEFT"),
        rightPath: env("VISUAL_RIGHT"),
      });
      say(JSON.stringify({ prompt: context.version, model: context.model, ...verdict }, null, 2));
    } else if (mode === "calibrate") {
      /* One or more label folders, one per line; reported each and combined. */
      const directories = env("VISUAL_DIR").split("\n").filter(Boolean);
      const everyPair: LabeledPair[] = [];
      let isPartial = false;
      let notJudged = 0;
      for (const directory of directories) {
        if (isPartial) break;
        const labels = JSON.parse(
          readFileSync(join(directory, "labels.json"), "utf8"),
        ) as Label[];
        const pairs: LabeledPair[] = [];
        for (const label of labels) {
          const name = label.pair ?? `${label.slug}_${label.left}${label.right}`;
          const leftPath = join(directory, "jpg", `${label.slug}-${label.left}.jpg`);
          const rightPath = join(directory, "jpg", `${label.slug}-${label.right}.jpg`);
          progress(`${basename(directory)} ${name} (${label.left} vs ${label.right})`);
          let forward;
          let swappedRaw;
          try {
            forward = await judgePair(judge, { leftPath, rightPath });
            swappedRaw = await judgePair(judge, {
              leftPath: rightPath,
              rightPath: leftPath,
            });
          } catch (error) {
            /*
              Out of quota: report the pairs judged so far, marked partial.
              Any other failure (the model never produced valid JSON) skips
              this pair and says so, instead of losing the whole run.
            */
            if (error instanceof CacheMissError) {
              notJudged += 1;
              continue;
            }
            if (!(error instanceof DailyQuotaError)) {
              say(`Skipped ${name}: ${(error as Error).message}`);
              continue;
            }
            say(`${error.message} Partial: ${pairs.length} of ${labels.length} pairs in ${directory}.`);
            isPartial = true;
            break;
          }
          pairs.push({
            pair: name,
            owner: label.choice,
            note: label.note ?? "",
            forward,
            swappedRaw,
          });
        }
        const summary = summarizeAgreement(pairs);
        const report = formatAgreement(
          `${basename(directory)}: prompt ${context.version}, ${context.model}`,
          summary,
        );
        const stem = join(directory, `visual-calibration-${context.version}-${context.model}`);
        writeFileSync(
          `${stem}.json`,
          `${JSON.stringify({ version: context.version, model: context.model, summary, pairs }, null, 2)}\n`,
        );
        writeFileSync(`${stem}.md`, report);
        say(report);
        everyPair.push(...pairs);
      }
      if (notJudged > 0) {
        say(`Cache-only: ${notJudged} labeled pair(s) not judged yet are left out.`);
      }
      if (directories.length > 1) {
        const combined = summarizeAgreement(everyPair);
        say(
          formatAgreement(
            `Combined: prompt ${context.version}, ${context.model}`,
            combined,
          ).split("\n| Pair")[0],
        );
      }
    } else if (mode === "compare") {
      /* Same slug and letter in two batches, sides chosen per draft. */
      const [first, second] = env("VISUAL_DIR").split("\n").filter(Boolean);
      const names = readdirSync(join(first, "jpg"))
        .filter((name) => /^.+-[A-Z]\.jpg$/.test(name))
        .filter((name) => existsSync(join(second, "jpg", name)))
        .sort();
      const rows: Array<{
        draft: string;
        isFirstOnLeft: boolean;
        outcome: CompareOutcome;
        verdict: VisualVerdict;
      }> = [];
      for (const name of names) {
        const draft = name.replace(/\.jpg$/, "");
        const isFirstOnLeft = isFirstBatchOnLeft(draft);
        const firstPath = join(first, "jpg", name);
        const secondPath = join(second, "jpg", name);
        progress(`${draft}`);
        let verdict: VisualVerdict;
        try {
          verdict = await judgePair(judge, {
            leftPath: isFirstOnLeft ? firstPath : secondPath,
            rightPath: isFirstOnLeft ? secondPath : firstPath,
          });
        } catch (error) {
          /* Cache-only, out of quota or never parsed: leave the draft out. */
          if (!(error instanceof CacheMissError)) {
            say(`Skipped ${draft}: ${(error as Error).message}`);
          }
          if (error instanceof DailyQuotaError) break;
          continue;
        }
        rows.push({ draft, isFirstOnLeft, outcome: compareOutcome(verdict, isFirstOnLeft), verdict });
      }
      const tally = tallyOutcomes(rows.map((row) => row.outcome));
      const firstName = basename(first);
      const secondName = basename(second);
      function label(outcome: CompareOutcome): string {
        if (outcome === "first") return firstName;
        if (outcome === "second") return secondName;
        return outcome;
      }
      const markdown = [
        `# ${firstName} vs ${secondName}, same drafts (prompt ${context.version}, ${context.model})`,
        "",
        `Each draft judged once, with the batch on the left chosen per draft (${rows.filter((row) => row.isFirstOnLeft).length} of ${rows.length} with ${firstName} on the left). Judged ${rows.length} of ${names.length} drafts.`,
        "",
        `- ${firstName} better: ${tally.first}`,
        `- ${secondName} better: ${tally.second}`,
        `- same: ${tally.same}`,
        `- both-bad: ${tally["both-bad"]}`,
        "",
        "| Draft | Better | Lean | Confidence | Summary |",
        "| --- | --- | --- | --- | --- |",
        ...rows.map((row) => {
          const lean = row.verdict.lean === "none" ? "none" : label(compareOutcome({ ...row.verdict, winner: row.verdict.lean }, row.isFirstOnLeft));
          return `| ${row.draft} | ${label(row.outcome)} | ${lean} | ${row.verdict.confidence.toFixed(2)} | ${row.verdict.summary.replace(/\|/g, "/")} |`;
        }),
      ].join("\n");
      const stem = join(second, `visual-vs-${firstName}`);
      writeFileSync(
        `${stem}.json`,
        `${JSON.stringify({ version: context.version, model: context.model, first, second, tally, rows }, null, 2)}\n`,
      );
      writeFileSync(`${stem}.md`, `${markdown}\n`);
      say(markdown);
    } else if (mode === "batch") {
      const directory = env("VISUAL_DIR");
      const jpgDirectory = join(directory, "jpg");
      const slugs = [
        ...new Set(
          readdirSync(jpgDirectory)
            .map((name) => name.match(/^(.+)-[A-Z]\.jpg$/)?.[1])
            .filter((slug): slug is string => slug !== undefined),
        ),
      ].sort();
      const brands: BatchBrandResult[] = [];
      for (const slug of slugs) {
        const pairs: BatchBrandResult["pairs"] = [];
        for (const [left, right] of [["A", "B"], ["B", "C"], ["A", "C"]] as const) {
          const leftPath = join(jpgDirectory, `${slug}-${left}.jpg`);
          const rightPath = join(jpgDirectory, `${slug}-${right}.jpg`);
          if (!existsSync(leftPath) || !existsSync(rightPath)) continue;
          progress(`${slug} ${left}${right}`);
          const forward = await judgePair(judge, { leftPath, rightPath });
          const swapped = await judgePair(judge, {
          leftPath: rightPath,
          rightPath: leftPath,
        });
          pairs.push({ left, right, forward, swapped, result: combineOrders(forward, swapped) });
        }
        brands.push({ slug, pairs, ...rankDrafts(pairs) });
      }
      writeFileSync(
        join(directory, "visual.json"),
        `${JSON.stringify({ version: context.version, model: context.model, brands }, null, 2)}\n`,
      );
      writeFileSync(join(directory, "visual.md"), formatBatch(context.version, brands));
      say(formatBatch(context.version, brands));
    } else {
      throw new Error(`Unknown VISUAL_MODE ${JSON.stringify(mode)}`);
    }
    say(
      `Model calls: ${stats.calls} (${stats.retries} retries), cache hits: ${stats.cacheHits}, tokens in ${stats.inputTokens}, out ${stats.outputTokens}.`,
    );
  },
  6 * 60 * 60 * 1000,
);
