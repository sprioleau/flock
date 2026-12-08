/*
  "How often does this agent check?" in plain words, for every place the
  agents dialog states it.

  An agent's own cooldown can be shorter than a minute, but the shared model
  budget lets agents run at most once a minute per email
  (convex/model/modelBudget.ts), so anything faster is stated as once a
  minute. Saying "every 20 seconds" would promise checks that never happen.
*/

const MIN_EFFECTIVE_SECONDS = 60;

export function formatCheckFrequency(cooldownSeconds: number): string {
  const effectiveSeconds = Math.max(MIN_EFFECTIVE_SECONDS, Math.round(cooldownSeconds));
  if (effectiveSeconds < 90) {
    return "Checks about once a minute";
  }
  if (effectiveSeconds < 120) {
    return `Checks about every ${effectiveSeconds} seconds`;
  }
  return `Checks about every ${Math.round(effectiveSeconds / 60)} minutes`;
}
