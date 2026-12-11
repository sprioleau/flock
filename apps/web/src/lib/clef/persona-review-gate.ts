import { readNoul, runClef, type ClefConfig, type ClefModel, type ClefQuestion } from "./clef-client";

/*
  A Clef gate in front of the persona review.

  The review (api/personas/run-review.ts) asks Gemini to review the outline
  as every enabled persona and return findings. PostHog, Dec 8 to 11: 65 of
  86 runs (76%) came back with NO findings, and 14 failed on the shared free
  Gemini quota. Whether a persona has anything to say is a yes/no decision;
  only the findings themselves need text. So Clef asks, per persona, "would
  this persona genuinely flag something here?" and Gemini runs only for the
  personas that would, or not at all.
*/

export interface GatedPersona {
  slug: string;
  name: string;
  personaMarkdown: string;
}

function questionIdFor(slug: string): string {
  return slug.replace(/[^A-Za-z0-9_.-]/g, "_");
}

export function buildPersonaGateQuestions(personas: readonly GatedPersona[]): Record<string, ClefQuestion> {
  const questions: Record<string, ClefQuestion> = {};
  for (const persona of personas) {
    questions[questionIdFor(persona.slug)] = {
      type: "noul",
      instructions: `Would the reviewer "${persona.name}" (defined under personas.${questionIdFor(persona.slug)}) genuinely flag at least one issue in this email that its own definition covers and that is not already in openFindings? Zero findings is a perfectly good answer; nitpicks do not count.`,
    };
  }
  return questions;
}

export interface PersonaGateResult {
  /*
    Slugs of the personas Gemini should still review as.
  */
  slugsToReview: string[];
  probabilities: Record<string, number>;
  latencyMs: number;
  inputTokens: number | null;
}

export async function runPersonaReviewGate({
  config,
  model,
  personas,
  outline,
  openFindings,
  threshold = 0.5,
  abortSignal,
}: {
  config: ClefConfig;
  model: ClefModel;
  personas: readonly GatedPersona[];
  outline: string;
  openFindings?: string;
  threshold?: number;
  abortSignal?: AbortSignal;
}): Promise<PersonaGateResult> {
  const personaDefinitions: Record<string, string> = {};
  for (const persona of personas) personaDefinitions[questionIdFor(persona.slug)] = persona.personaMarkdown;
  const result = await runClef({
    config,
    request: {
      model,
      state: {
        task: "A panel of advisory reviewer personas looks at a marketing email, shown as an outline: one line per block with its visible content and set properties.",
        personas: personaDefinitions,
        emailOutline: outline,
        ...(openFindings === undefined ? {} : { openFindings }),
      },
      questions: buildPersonaGateQuestions(personas),
      ...(abortSignal === undefined ? {} : { abortSignal }),
    },
  });
  const probabilities: Record<string, number> = {};
  const slugsToReview: string[] = [];
  for (const persona of personas) {
    const probability = readNoul(result.answers[questionIdFor(persona.slug)]);
    /*
      No answer → keep the persona: the gate may only skip on a confident no.
    */
    if (probability === null || probability >= threshold) slugsToReview.push(persona.slug);
    if (probability !== null) probabilities[persona.slug] = probability;
  }
  return { slugsToReview, probabilities, latencyMs: result.latencyMs, inputTokens: result.usage.inputTokens };
}
