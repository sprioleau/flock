import { renderToHTML } from "@flock/email-sdk";
import { buildBenchDocuments } from "../fixtures";
import { judgeEmailHtml } from "./judge";
import type { Defect } from "./types";

export interface QualityEntry {
  name: string;
  score: number;
  blockers: number;
  defects: Defect[];
}

export interface QualityScoreboard {
  entries: QualityEntry[];
  meanScore: number;
}

export function judgeNamedHtml(name: string, html: string): QualityEntry {
  const { defects, score } = judgeEmailHtml(html);
  return {
    name,
    score,
    blockers: defects.filter((found) => found.severity === "blocker").length,
    defects,
  };
}

function summarize(entries: QualityEntry[]): QualityScoreboard {
  const meanScore =
    entries.length === 0
      ? 0
      : Math.round(
          (entries.reduce((total, entry) => total + entry.score, 0) /
            entries.length) *
            10,
        ) / 10;
  return { entries, meanScore };
}

/*
  Every bench fixture rendered with renderToHTML and judged. Deterministic and
  offline.
*/
export async function computeQualityScoreboard(): Promise<QualityScoreboard> {
  const entries = await Promise.all(
    buildBenchDocuments().map(async ({ name, doc }) =>
      judgeNamedHtml(name, await renderToHTML(doc)),
    ),
  );
  return summarize(entries);
}

/*
  Any set of already-rendered HTML files (the --dir mode). Not ratcheted.
*/
export function scoreHtmlFiles(
  files: readonly { name: string; html: string }[],
): QualityScoreboard {
  return summarize(files.map(({ name, html }) => judgeNamedHtml(name, html)));
}
