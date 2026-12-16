import {
  VISUAL_CRITERIA,
  type ImageTile,
  type VisualCriterion,
} from "./types";

/*
  The fixed prompt of the pairwise visual judge. Every version ever used for a
  reported number stays here so a rerun reproduces it; the cache is keyed by
  version, so editing a version's text in place would silently serve stale
  verdicts. Add a new version instead and point DEFAULT_PROMPT_VERSION at it.
*/

/*
  Good work from real brands (Email Love audit crops, 2026-12-15). The crops
  folder is git-ignored, so only the names live in the repo. Chosen for range:
  a photo hero on a brand color, alternating image and color blocks, an image
  collage with a portrait kept clear of text and an icon-led brand color page.
*/
export const REFERENCE_CROPS = [
  "hero-2368899-1.jpg",
  "grid-2421279-1.jpg",
  "divider-2441456-1.jpg",
  "shape-2415598-2.jpg",
] as const;

export const CRITERION_GUIDE: Record<VisualCriterion, string> = {
  imageUse:
    "real photography or product imagery that shows what the brand sells, enough of it for the email's length, and not several near-identical shots",
  imageShape:
    "variety in image shapes and crops (full bleed, inset, rounded, circle, arch) instead of only identical rectangles",
  layoutVariety:
    "sections that differ from each other (columns, grids, split image and text, color blocks) instead of one centered column repeated",
  hierarchy:
    "a clear focal point, readable headline sizes, a visible call to action and even spacing and alignment",
  brandPresence:
    "a real logo in the header (a grey placeholder box or a missing logo counts against it) and a look that could only be this brand",
  color:
    "use of brand or image colors as section and page backgrounds instead of all white or all one neutral",
  textOverFaces:
    "overlay text kept clear of people's faces and of logos; text placed over a face or a logo counts against it",
};

type PromptVersion = {
  instructions: string;
  /* Ask for a standalone assessment of each email before comparing. */
  hasAssessments?: boolean;
};

const SHARED_OUTPUT = `Answer with JSON only, following the schema:
- winner: "left", "right", "same" (equally good) or "both-bad".
- lean: the side that is ahead even if both are bad or close ("left", "right" or "none").
- confidence: 0 to 1, how sure you are of winner.
- criteria: for each criterion, which side is better ("left", "right" or "same") and a note of at most 20 words naming what you saw.
- summary: one or two sentences.`;

function criteriaList(): string {
  return VISUAL_CRITERIA.map(
    (key) => `- ${key}: ${CRITERION_GUIDE[key]}`,
  ).join("\n");
}

const ASSESSMENT_OUTPUT = `Answer with JSON only, following the schema:
- leftAssessment: LEFT judged on its own against the references, before any comparison: what works, what fails and whether a brand team would send it as is. At most 40 words.
- rightAssessment: the same for RIGHT, on its own.
- criteria: for each criterion, which side is better ("left", "right" or "same") and a note of at most 20 words naming what you saw.
- lean: the side that is ahead even if both are bad or close ("left", "right" or "none").
- winner: "left", "right", "same" (equally good) or "both-bad".
- confidence: 0 to 1, how sure you are of winner.
- summary: one or two sentences.`;

export const PROMPT_VERSIONS: Record<string, PromptVersion> = {
  v1: {
    instructions: `You are a senior email designer reviewing two marketing email drafts for the same brand, shown side by side as LEFT and RIGHT. Tall emails are split into numbered parts, top to bottom.

First you are shown reference crops from professional brand emails. They set the quality bar: rich imagery, varied layouts, brand color and confident hierarchy. Do not compare the drafts to their content or brands, only to their level of craft.

Judge only what is visible. Ignore the wording of the copy unless it affects legibility. Criteria:
${criteriaList()}

Decide:
- "left" or "right" when one draft is clearly the one a brand team should send.
- "same" when they are equally good and either could be sent.
- "both-bad" when neither meets the bar of the references well enough to send, for example both rely on text with little or no imagery, or both lack a logo and brand color. Still set lean to the better one.

${SHARED_OUTPUT}`,
  },
  /*
    v2: v1 favored whichever email was on the left (9 of 12 outright wins on
    batch 01). Each email is now assessed alone first, the order is declared
    meaningless and the placeholder logo every current draft shares is kept
    from deciding the outcome alone.
  */
  v2: {
    hasAssessments: true,
    instructions: `You are a senior email designer reviewing two marketing email drafts for the same brand, shown as LEFT and RIGHT. Tall emails are split into numbered parts, top to bottom. The two emails are in random order: position carries no information, so never prefer an email for being first or second.

First you are shown reference crops from professional brand emails. They set the quality bar: rich imagery, varied layouts, brand color and confident hierarchy. Do not compare the drafts to their content or brands, only to their level of craft.

Work in this order:
1. Assess LEFT on its own against the references, as if RIGHT did not exist.
2. Assess RIGHT on its own the same way.
3. Only then compare them criterion by criterion and decide.

Judge only what is visible. Ignore the wording of the copy unless it affects legibility. Criteria:
${criteriaList()}

A grey placeholder box where the logo belongs is a known gap in every draft at this stage. Record it under brandPresence, but it must not decide the winner or make an email bad by itself.

Decide:
- "left" or "right" when one draft is clearly the one a brand team should send.
- "same" when both could be sent and neither is clearly better.
- "both-bad" when neither could be sent as is: both rely on text with little or no real imagery, or both have visible defects such as broken grids, text over faces or images that show nothing about the brand. Still set lean to the better one.
- When the drafts differ only slightly, prefer "same" or "both-bad" with a lean over naming a winner.

${ASSESSMENT_OUTPUT}`,
  },
};

export const DEFAULT_PROMPT_VERSION = "v1";

export function promptInstructions(version: string): string {
  const prompt = PROMPT_VERSIONS[version];
  if (prompt === undefined) {
    throw new Error(
      `Unknown prompt version ${version}. Known: ${Object.keys(PROMPT_VERSIONS).join(", ")}.`,
    );
  }
  return prompt.instructions;
}

export type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

function imagePart(tile: ImageTile): GeminiPart {
  return { inlineData: { mimeType: "image/jpeg", data: tile.base64 } };
}

function emailParts(label: string, tiles: ImageTile[]): GeminiPart[] {
  if (tiles.length === 0) throw new Error(`${label} email has no image.`);
  if (tiles.length === 1) return [{ text: `${label} email:` }, imagePart(tiles[0])];
  return tiles.flatMap((tile, index) => [
    { text: `${label} email, part ${index + 1} of ${tiles.length}:` },
    imagePart(tile),
  ]);
}

/*
  The user turn: instructions, the references, then LEFT and RIGHT. Text labels
  sit right before each image so the model never has to count images.
*/
export function assembleVisualParts(input: {
  version: string;
  references: ImageTile[];
  left: ImageTile[];
  right: ImageTile[];
}): GeminiPart[] {
  const parts: GeminiPart[] = [{ text: promptInstructions(input.version) }];
  input.references.forEach((tile, index) => {
    parts.push({
      text: `Reference ${index + 1} of ${input.references.length} (good work, not part of the comparison):`,
    });
    parts.push(imagePart(tile));
  });
  parts.push(...emailParts("LEFT", input.left));
  parts.push(...emailParts("RIGHT", input.right));
  parts.push({ text: "Compare LEFT and RIGHT now and answer with the JSON." });
  return parts;
}

const SIDE_SCHEMA = { type: "STRING", enum: ["left", "right", "same"] };

/* Gemini's OpenAPI subset for structured output (the v1 shape). */
export const VERDICT_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    winner: { type: "STRING", enum: ["left", "right", "same", "both-bad"] },
    lean: { type: "STRING", enum: ["left", "right", "none"] },
    confidence: { type: "NUMBER" },
    criteria: {
      type: "OBJECT",
      properties: Object.fromEntries(
        VISUAL_CRITERIA.map((key) => [
          key,
          {
            type: "OBJECT",
            properties: { better: SIDE_SCHEMA, note: { type: "STRING" } },
            required: ["better", "note"],
          },
        ]),
      ),
      required: [...VISUAL_CRITERIA],
    },
    summary: { type: "STRING" },
  },
  required: ["winner", "lean", "confidence", "criteria", "summary"],
  propertyOrdering: ["criteria", "lean", "winner", "confidence", "summary"],
};

/*
  The schema for a prompt version. It is derived from the version alone, so
  the version in the cache key covers it.
*/
export function verdictResponseSchema(version: string): typeof VERDICT_RESPONSE_SCHEMA & {
  properties: Record<string, unknown>;
} {
  if (PROMPT_VERSIONS[version]?.hasAssessments !== true) return VERDICT_RESPONSE_SCHEMA;
  return {
    ...VERDICT_RESPONSE_SCHEMA,
    properties: {
      leftAssessment: { type: "STRING" },
      rightAssessment: { type: "STRING" },
      ...VERDICT_RESPONSE_SCHEMA.properties,
    },
    required: ["leftAssessment", "rightAssessment", ...VERDICT_RESPONSE_SCHEMA.required],
    propertyOrdering: [
      "leftAssessment",
      "rightAssessment",
      ...VERDICT_RESPONSE_SCHEMA.propertyOrdering,
    ],
  };
}
