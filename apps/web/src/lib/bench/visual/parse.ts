import {
  VISUAL_CRITERIA,
  type CriterionNote,
  type VisualCriterion,
  type VisualLean,
  type VisualSide,
  type VisualVerdict,
  type VisualWinner,
} from "./types";

/*
  Turns the model's text into a VisualVerdict. Structured output usually gives
  clean JSON, but a fenced block or a stray sentence around it is tolerated.
  Anything missing or out of range throws so a bad answer is never cached as a
  verdict.
*/

const WINNERS: VisualWinner[] = ["left", "right", "same", "both-bad"];
const SIDES: VisualSide[] = ["left", "right", "same"];
const LEANS: VisualLean[] = ["left", "right", "none"];

function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced?.[1] ?? text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new Error("Visual judge answer has no JSON object.");
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

function normalizeWord(value: unknown): string {
  return typeof value === "string"
    ? value.trim().toLowerCase().replace(/[\s_]+/g, "-")
    : "";
}

function pick<T extends string>(
  value: unknown,
  rule: { allowed: T[]; field: string },
): T {
  const { allowed, field } = rule;
  const word = normalizeWord(value);
  const match = allowed.find((option) => option === word);
  if (match === undefined) {
    throw new Error(
      `Visual judge field ${field} is ${JSON.stringify(value)}; expected one of ${allowed.join(", ")}.`,
    );
  }
  return match;
}

export function parseVerdict(text: string): VisualVerdict {
  const raw = extractJson(text) as Record<string, unknown>;
  const winner = pick(raw.winner, { allowed: WINNERS, field: "winner" });
  const leanWord = normalizeWord(raw.lean);
  /* A clear winner implies its own lean when the model leaves lean empty. */
  const lean: VisualLean =
    leanWord === "" && (winner === "left" || winner === "right")
      ? winner
      : pick(raw.lean, { allowed: LEANS, field: "lean" });
  const confidenceNumber = Number(raw.confidence);
  if (!Number.isFinite(confidenceNumber)) {
    throw new Error("Visual judge confidence is not a number.");
  }
  /* Some answers use 0 to 100. */
  const scaled = confidenceNumber > 1 ? confidenceNumber / 100 : confidenceNumber;
  const confidence = Math.min(1, Math.max(0, scaled));
  const rawCriteria = (raw.criteria ?? {}) as Record<string, unknown>;
  const criteria = Object.fromEntries(
    VISUAL_CRITERIA.map((key): [VisualCriterion, CriterionNote] => {
      const entry = rawCriteria[key] as Record<string, unknown> | undefined;
      if (entry === undefined || entry === null) {
        throw new Error(`Visual judge is missing criterion ${key}.`);
      }
      return [
        key,
        {
          better: pick(entry.better, { allowed: SIDES, field: `criteria.${key}.better` }),
          note: typeof entry.note === "string" ? entry.note.trim() : "",
        },
      ];
    }),
  ) as Record<VisualCriterion, CriterionNote>;
  const summary = typeof raw.summary === "string" ? raw.summary.trim() : "";
  const verdict: VisualVerdict = { winner, lean, confidence, criteria, summary };
  if (typeof raw.leftAssessment === "string" || typeof raw.rightAssessment === "string") {
    verdict.assessments = {
      left: String(raw.leftAssessment ?? "").trim(),
      right: String(raw.rightAssessment ?? "").trim(),
    };
  }
  return verdict;
}

function mirrorSide<T extends string>(side: T): T {
  if (side === "left") return "right" as T;
  if (side === "right") return "left" as T;
  return side;
}

/*
  A verdict from a request with the emails swapped, rewritten so left and
  right mean the original positions again.
*/
export function unswapVerdict(verdict: VisualVerdict): VisualVerdict {
  return {
    ...verdict,
    winner: mirrorSide(verdict.winner),
    lean: mirrorSide(verdict.lean),
    criteria: Object.fromEntries(
      VISUAL_CRITERIA.map((key) => [
        key,
        { ...verdict.criteria[key], better: mirrorSide(verdict.criteria[key].better) },
      ]),
    ) as Record<VisualCriterion, CriterionNote>,
    ...(verdict.assessments === undefined
      ? {}
      : { assessments: { left: verdict.assessments.right, right: verdict.assessments.left } }),
  };
}
