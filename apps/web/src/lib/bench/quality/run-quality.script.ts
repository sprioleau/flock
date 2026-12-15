import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test, vi } from "vitest";
import { tightenQualityBudgets, type QualityBudgets } from "./budgets";
import {
  QUALITY_BUDGETS_PATH,
  QUALITY_JSON_PATH,
  QUALITY_MARKDOWN_PATH,
  readQualityBudgets,
} from "./files";
import { formatQualityMarkdown, formatQualityTable } from "./format-markdown";
import { computeQualityScoreboard, scoreHtmlFiles } from "./scoreboard";
import { formatReferenceRanges } from "./reference";
import { formatVarietyReport } from "./variety";
import { countMaskClips, formatMaskClipReport, parseSafeZoneSidecar } from "./mask-clips";

/*
  The body of `pnpm --filter web bench:quality` (scripts/bench-quality.mjs
  runs this file under vitest). Not a *.test.ts file, so `pnpm test` skips it.

  Environment set by the wrapper:
    QUALITY_DIR=<folder>       score every .html file there and print a table
                               (no files written, no ratchet)
    BENCH_UPDATE_BUDGETS=1     lock in improvements (never loosens)
    BENCH_ALLOW_REGRESSION=1   with the above, also accept worse numbers
    QUALITY_OUT=<file>         where to put the printed text; vitest swallows
                               console output, so the wrapper prints this file
*/

function say(text: string): void {
  const out = process.env.QUALITY_OUT;
  if (out !== undefined && out !== "") appendFileSync(out, `${text}\n`);
  else console.log(text);
}

vi.mock("@/lib/content-ingestion/ingest-page", () => ({
  readWebPage: async () => ({}),
  ingestPage: async () => ({}),
}));

test("quality scoreboard", async () => {
  const directory = process.env.QUALITY_DIR;
  if (directory !== undefined && directory !== "") {
    const names = readdirSync(directory)
      .filter((name) => name.toLowerCase().endsWith(".html"))
      .sort();
    const scoreboard = scoreHtmlFiles(
      names.map((name) => ({
        name: name.replace(/\.html$/i, ""),
        html: readFileSync(join(directory, name), "utf8"),
      })),
    );
    say(formatQualityTable(scoreboard));
    say(formatReferenceRanges(scoreboard.reference));
    say(formatVarietyReport(scoreboard.variety));
    /*
      Masks that clip a keep region, for emails with a safe zone sidecar
      (<name>.regions.json beside <name>.html; see mask-clips.ts).
    */
    const maskReports = names.flatMap((name) => {
      const base = name.replace(/\.html$/i, "");
      const sidecar = join(directory, `${base}.regions.json`);
      if (!existsSync(sidecar)) return [];
      return [
        {
          name: base,
          report: countMaskClips({
            html: readFileSync(join(directory, name), "utf8"),
            safeZones: parseSafeZoneSidecar(readFileSync(sidecar, "utf8")),
          }),
        },
      ];
    });
    say(formatMaskClipReport(maskReports));
    return;
  }

  const isUpdatingBudgets = process.env.BENCH_UPDATE_BUDGETS === "1";
  const isRegressionAllowed = process.env.BENCH_ALLOW_REGRESSION === "1";
  const scoreboard = await computeQualityScoreboard();
  let budgets: QualityBudgets = existsSync(QUALITY_BUDGETS_PATH)
    ? readQualityBudgets()
    : {};
  let failureMessage: string | null = null;
  if (isUpdatingBudgets) {
    const result = tightenQualityBudgets({
      scoreboard,
      budgets,
      isRegressionAllowed,
    });
    if (result.regressions.length > 0 && !isRegressionAllowed) {
      failureMessage = `Budgets not updated: ${result.regressions.length} fixture(s) got worse.\n${result.regressions.map((violation) => `- ${violation.message}`).join("\n")}\nRe-run with --allow-regression to accept them on purpose.`;
    } else {
      budgets = result.budgets;
      writeFileSync(
        QUALITY_BUDGETS_PATH,
        `${JSON.stringify(budgets, null, 2)}\n`,
      );
      say(
        `Quality budgets updated. Tightened or added: ${result.tightened.join(", ") || "none"}.`,
      );
    }
  }
  mkdirSync(join(QUALITY_JSON_PATH, ".."), { recursive: true });
  writeFileSync(QUALITY_JSON_PATH, `${JSON.stringify(scoreboard, null, 2)}\n`);
  writeFileSync(
    QUALITY_MARKDOWN_PATH,
    formatQualityMarkdown(scoreboard, budgets),
  );
  say(formatQualityTable(scoreboard, budgets));
  say(`Wrote ${QUALITY_JSON_PATH} and ${QUALITY_MARKDOWN_PATH}`);
  if (failureMessage !== null) throw new Error(failureMessage);
}, 120_000);
