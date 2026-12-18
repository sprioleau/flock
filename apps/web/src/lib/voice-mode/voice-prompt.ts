import { z } from "zod";

/*
  The slimmer-prompt experiment for spoken commands.

  A spoken command is nearly always a small edit to what is on screen, yet
  every agent turn reads the whole static prompt (about 4,000 tokens),
  including long sections on composing a new email, the post-build design
  review and imported HTML. The "slim" variant drops those sections for
  voice turns only, so Gemini reads less before it writes the edit.

  Each spoken command is assigned a variant at random and the variant rides
  on its timing record (voice_command in PostHog), so time-to-change can be
  compared like for like. Typed messages never change.
*/

export const voicePromptVariantSchema = z.enum(["full", "slim"]);
export type VoicePromptVariant = z.infer<typeof voicePromptVariantSchema>;

export function pickVoicePromptVariant(random: () => number = Math.random): VoicePromptVariant {
  return random() < 0.5 ? "slim" : "full";
}

/*
  Sections a small spoken edit does not need. Matched by their "## " heading.
*/
export const SLIM_VOICE_DROPPED_SECTIONS = [
  "## Composing a marketing email",
  "## After a whole-email build: the design review",
  "## Email best practices (brief)",
  "## Refining imported HTML",
  "## Talking to the user",
] as const;

export function toSlimVoiceInstructions(system: string): string {
  const lines = system.split("\n");
  const kept: string[] = [];
  let isDropping = false;
  for (const line of lines) {
    if (line.startsWith("## ")) {
      isDropping = SLIM_VOICE_DROPPED_SECTIONS.some((heading) => line.startsWith(heading));
    }
    if (!isDropping) {
      kept.push(line);
    }
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n");
}
