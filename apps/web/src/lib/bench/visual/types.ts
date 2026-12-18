/*
  Shared types for the pairwise visual judge (`pnpm --filter web bench:visual`).
  "left" and "right" are always positions in the request, never draft letters.
*/

export type VisualWinner = "left" | "right" | "same" | "both-bad";
export type VisualSide = "left" | "right" | "same";
export type VisualLean = "left" | "right" | "none";

export const VISUAL_CRITERIA = [
  "imageUse",
  "imageShape",
  "layoutVariety",
  "hierarchy",
  "brandPresence",
  "color",
  "textOverFaces",
] as const;

export type VisualCriterion = (typeof VISUAL_CRITERIA)[number];

export type CriterionNote = {
  better: VisualSide;
  note: string;
};

export type VisualVerdict = {
  winner: VisualWinner;
  /* Which side is ahead even when both are bad or close; "none" for a tie. */
  lean: VisualLean;
  confidence: number;
  criteria: Record<VisualCriterion, CriterionNote>;
  summary: string;
  /*
    Each email judged on its own before the comparison, from prompt versions
    whose schema asks for it (v2 on); absent before.
  */
  assessments?: { left: string; right: string };
};

/* A JPEG slice ready to send: base64 data plus its pixel size. */
export type ImageTile = {
  base64: string;
  width: number;
  height: number;
};
