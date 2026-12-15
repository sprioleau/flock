import { renderToHTML } from "@flock/email-sdk";
import { buildBenchDocuments } from "../fixtures";
import { buildSectionVarietyDocuments } from "./section-variety-fixtures";
import { judgeEmailHtml } from "./judge";
import { parseHtml } from "./html";
import { isButtonLike, isSampleImage } from "./rules";
import { documentShape } from "./structure";
import {
  computeReferenceRanges,
  describeReference,
  type DocumentReference,
  type ReferenceRanges,
} from "./reference";
import { computeVarietyReport, type VarietyReport } from "./variety";
import type { Defect } from "./types";

export interface QualityEntry {
  name: string;
  score: number;
  blockers: number;
  /*
    The hard gate: no blocker and a score at or above QUALITY_BAR.minScore.
  */
  meetsBar: boolean;
  defects: Defect[];
  /*
    The coarse structural shape of the hero and of every section, for the
    set-level variety report.
  */
  heroSignature: string;
  sectionSignatures: string[];
  /*
    Length, body font, image shape and transition facts for the reference
    ranges report.
  */
  reference: DocumentReference;
}

export interface QualityScoreboard {
  entries: QualityEntry[];
  meanScore: number;
  meetsBarCount: number;
  variety: VarietyReport;
  reference: ReferenceRanges;
}

export function judgeNamedHtml(name: string, html: string): QualityEntry {
  const { defects, score, meetsBar } = judgeEmailHtml(html);
  const shape = documentShape(parseHtml(html), {
    isSample: isSampleImage,
    isButtonLike,
  });
  return {
    name,
    score,
    blockers: defects.filter((found) => found.severity === "blocker").length,
    meetsBar,
    defects,
    heroSignature: shape.keys[shape.heroIndex] ?? "none",
    sectionSignatures: shape.keys,
    reference: describeReference(html),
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
  return {
    entries,
    meanScore,
    meetsBarCount: entries.filter((entry) => entry.meetsBar).length,
    variety: computeVarietyReport(entries),
    reference: computeReferenceRanges(entries.map((entry) => entry.reference)),
  };
}

/*
  Every bench fixture rendered with renderToHTML and judged. Deterministic and
  offline.
*/
export async function computeQualityScoreboard(): Promise<QualityScoreboard> {
  const entries = await Promise.all(
    [...buildBenchDocuments(), ...buildSectionVarietyDocuments()].map(
      async ({ name, doc }) => judgeNamedHtml(name, await renderToHTML(doc)),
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
