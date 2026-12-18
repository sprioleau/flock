import { MARKUP_SKILLS } from "@/app/api/chat/markup-variant";
import { readNoul, runClef, type ClefConfig, type ClefModel, type ClefQuestion } from "./clef-client";

/*
  Skill routing as a decision, not a generation.

  Today (markup pipeline) a keyword regex per skill pre-loads skills before
  the turn, and when it misses, the chat model spends a whole step calling
  loadSkill (PostHog, Dec 8 to 11: 7 of 70 turns, p50 3.5s for that step).
  Here Clef answers one yes/no question per skill in a single call, so the
  turn starts with the right tools already on.

  The question text says what each skill's TOOLS do in the markup pipeline,
  not the regex's keywords: in-place edits of text, colors, alignment and
  structure go through the always-on `edit` tool and need no skill at all.
  Each question names the plain edits that do NOT count (a heading, a link,
  a color, an existing image's size or crop, checking one detail), so a
  plain edit carries no skill tools and the declared tool set stays the same
  from turn to turn, which Gemini's implicit cache needs. The regex fallback
  (routeMarkupSkills) follows the same rule.
*/

const SKILL_QUESTIONS: Readonly<Record<string, string>> = {
  "web-reading":
    "Does the request need a web page fetched and read: the person gives a URL or site to pull copy, products, images or brand details from?",
  "brand-and-style":
    "Does the request ask to apply a saved brand kit or theme to a whole draft (for example 'apply my brand kit', 'use the Allbirds theme on this draft')? Changing individual colors, fonts or text styles does NOT count.",
  layout:
    "Does the request need whole-section building: redesigning or rebuilding the entire email, adding a new prebuilt section (hero, footer, testimonials, columns, stats band, product grid), adding a shaped divider (slant, wave, curve, zigzag) or proposing section variations or moving and reordering whole sections? Fixing a heading, link, color, spacing or other setting inside an existing section, moving a block inside a section or removing a section, does NOT count.",
  images:
    "Does the request need a picture the email does not have yet: finding a photo or logo in the person's library, choosing a different or new photo, or generating an image or illustration? Changing an existing image's size, crop, corners, alignment, alt text or link, or putting in an image URL the person gave, does NOT count.",
  "review-and-send":
    "Does the request ask for a review or QA pass over the whole rendered email ('check this for problems before I send it'), to switch the preview (mobile, desktop, dark mode), for improvement suggestions as cards, or to send a test email? Checking or fixing one detail ('check the heading', 'make sure the footer is centered', 'fix the link') does NOT count.",
  "drafts-and-versions":
    "Does the request ask to create a new or separate draft, make variants as new drafts, or go back to an earlier version?",
  workspace: "Does the request ask to open an editor panel or create a new reviewer agent or persona?",
};

export const CLEF_ROUTED_SKILL_NAMES: readonly string[] = MARKUP_SKILLS.map((skill) => skill.name).filter(
  (name) => SKILL_QUESTIONS[name] !== undefined,
);

export function buildSkillRoutingQuestions(): Record<string, ClefQuestion> {
  const questions: Record<string, ClefQuestion> = {};
  for (const name of CLEF_ROUTED_SKILL_NAMES) {
    questions[name] = { type: "noul", instructions: SKILL_QUESTIONS[name]! };
  }
  return questions;
}

export interface ClefSkillRoute {
  skillNames: string[];
  probabilities: Record<string, number>;
  latencyMs: number;
  inputTokens: number | null;
}

export async function routeSkillsWithClef({
  config,
  model,
  request,
  previousAssistantText,
  threshold = 0.5,
  abortSignal,
}: {
  config: ClefConfig;
  model: ClefModel;
  /*
    The person's latest message, WITHOUT the auto-attached document context.
  */
  request: string;
  /*
    The assistant's last reply, when there is one: "yes, do that" only makes
    sense next to the question it answers.
  */
  previousAssistantText?: string;
  threshold?: number;
  abortSignal?: AbortSignal;
}): Promise<ClefSkillRoute> {
  const result = await runClef({
    config,
    request: {
      model,
      state: {
        product: "Flock, an editor where an assistant builds and edits one marketing email on a canvas.",
        ...(previousAssistantText === undefined ? {} : { assistantLastSaid: previousAssistantText }),
        personLatestRequest: request,
      },
      questions: buildSkillRoutingQuestions(),
      ...(abortSignal === undefined ? {} : { abortSignal }),
    },
  });
  const probabilities: Record<string, number> = {};
  const skillNames: string[] = [];
  for (const name of CLEF_ROUTED_SKILL_NAMES) {
    const probability = readNoul(result.answers[name]);
    if (probability === null) continue;
    probabilities[name] = probability;
    if (probability >= threshold) skillNames.push(name);
  }
  return { skillNames, probabilities, latencyMs: result.latencyMs, inputTokens: result.usage.inputTokens };
}
